import { DomainUserAbortError } from '../api/domain-errors.js'
import { getInvokedSkillsForAgent } from '../../bootstrap/state.js'
import type { QuerySource } from '../../constants/querySource.js'
import type { ToolUseContext, CanUseToolFn } from '../../Tool.js'
import type { LocalAgentTaskState } from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import { isLocalShellTask } from '../../tasks/LocalShellTask/guards.js'
import type { TaskState } from '../../tasks/types.js'
import { FileReadTool } from '../../tools/FileReadTool/FileReadTool.js'
import type { DomainStreamEvent } from '../../types/domain.js'
import type { AgentId } from '../../types/ids.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  UserMessage,
} from '../../types/message.js'
import {
  createAttachmentMessage,
  generateFileAttachment,
  getAgentListingDeltaAttachment,
  getDeferredToolsDeltaAttachment,
  getMcpInstructionsDeltaAttachment,
  getMcpToolsDeltaAttachment,
  getAssistantModeAttachment,
  getCoordinatorModeAttachment,
  getSessionGuidanceAttachment,
  getSubagentGuidanceAttachment,
  getGitInstructionsAttachment,
} from '../../utils/attachments.js'
import { snapshotPlanModeRenderContext } from '../../utils/planMode.js'
import { isMemoryFilePath } from '../../utils/claudemd.js'
import {
  COMPACT_MAX_OUTPUT_TOKENS,
  getModelMaxOutputTokens,
} from '../../utils/context.js'
import { logForDebugging } from '../../utils/debug.js'
import { getConversationIdentity } from '../../utils/conversationIdentity.js'
import { hasExactErrorMessage } from '../../utils/errors.js'
import {
  type CacheSafeParams,
  runForkedAgent,
} from '../../utils/forkedAgent.js'
import { logError } from '../../utils/log.js'
import {
  createUserMessage,
  getAssistantMessageText,
  getLastAssistantMessage,
  getMessagesAfterCompactBoundary,
  normalizeMessagesForAPI,
} from '../../utils/messages.js'
import { expandPath } from '../../utils/path.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import { getPlan, getPlanFilePath } from '../../utils/plans.js'
import {
  isSessionActivityTrackingActive,
  sendSessionActivitySignal,
} from '../../utils/sessionActivity.js'
import { sleep } from '../../utils/sleep.js'
import { jsonStringify } from '../../utils/slowOperations.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { getTaskOutputPath } from '../../utils/task/diskOutput.js'
import { queryModelWithStreaming } from '../api/claude.js'
import { getPromptTooLongTokenGap } from '../api/errors.js'
import { getRetryDelay } from '../api/withRetry.js'
import {
  roughTokenCountEstimation,
  roughTokenCountEstimationForMessages,
} from '../tokenEstimation.js'
import { groupMessagesByApiRound } from './grouping.js'

export const POST_COMPACT_MAX_FILES_TO_RESTORE = 5
export const POST_COMPACT_TOKEN_BUDGET = 50_000
export const POST_COMPACT_MAX_TOKENS_PER_FILE = 5_000
// Skills can be large (e.g. verify=18.7KB). Re-injected
// unbounded on every compact → 5-10K tok/compact. Per-skill truncation beats
// dropping — instructions at the top of a skill file are usually the critical
// part. Budget sized to hold ~5 skills at the per-skill cap.
export const POST_COMPACT_MAX_TOKENS_PER_SKILL = 5_000
export const POST_COMPACT_SKILLS_TOKEN_BUDGET = 25_000
const MAX_COMPACT_STREAMING_RETRIES = 2

/**
 * Strip image blocks from user messages before sending for compaction.
 * Images are not needed for generating a conversation summary and can
 * cause the compaction API call itself to hit the prompt-too-long limit,
 * especially in CCD sessions where users frequently attach images.
 * Replaces image blocks with a text marker so the summary still notes
 * that an image was shared.
 *
 * Note: Only user messages contain images (either directly attached or within
 * tool_result content from tools). Assistant messages contain text, tool_use,
 * and thinking blocks but not images.
 */
export function stripImagesFromMessages(messages: Message[]): Message[] {
  return messages.map(message => {
    if (message.type !== 'user') {
      return message
    }

    const content = message.message.content
    if (!Array.isArray(content)) {
      return message
    }

    let hasMediaBlock = false
    const newContent = content.flatMap(block => {
      if (block.type === 'image') {
        hasMediaBlock = true
        return [{ type: 'text' as const, text: '[image]' }]
      }
      if (block.type === 'document') {
        hasMediaBlock = true
        return [{ type: 'text' as const, text: '[document]' }]
      }
      if (block.type === 'tool_result' && Array.isArray(block.content)) {
        let toolHasMedia = false
        const newToolContent = block.content.map(item => {
          if (item.type === 'image') {
            toolHasMedia = true
            return { type: 'text' as const, text: '[image]' }
          }
          if (item.type === 'document') {
            toolHasMedia = true
            return { type: 'text' as const, text: '[document]' }
          }
          return item
        })
        if (toolHasMedia) {
          hasMediaBlock = true
          return [{ ...block, content: newToolContent }]
        }
      }
      return [block]
    })

    if (!hasMediaBlock) {
      return message
    }

    return {
      ...message,
      message: {
        ...message.message,
        content: newContent,
      },
    } as typeof message
  })
}

export function stripReinjectedAttachments(messages: Message[]): Message[] {
  return messages
}

export const ERROR_MESSAGE_NOT_ENOUGH_MESSAGES =
  'Not enough messages to compact.'
export const MAX_PTL_RETRIES = 3
const PTL_RETRY_MARKER = '[earlier conversation truncated for compaction retry]'

/**
 * Drops the oldest API-round groups from messages until tokenGap is covered.
 * Falls back to dropping 20% of groups when the gap is unparseable (some
 * Vertex/Bedrock error formats). Returns null when nothing can be dropped
 * without leaving an empty summarize set.
 *
 * This is the last-resort escape hatch — when the compact request
 * itself hits prompt-too-long, the user is otherwise stuck. Dropping the
 * oldest context is lossy but unblocks them. The reactive-compact path
 * (compactMessages.ts) has the proper retry loop that peels from the tail;
 * this helper is the dumb-but-safe fallback for the proactive/manual path.
 */
export function truncateHeadForPTLRetry(
  messages: Message[],
  ptlResponse: AssistantMessage,
): Message[] | null {
  // Strip our own synthetic marker from a previous retry before grouping.
  // Otherwise it becomes its own group 0 and the 20% fallback stalls
  // (drops only the marker, re-adds it, zero progress on retry 2+).
  const input =
    messages[0]?.type === 'user' &&
    messages[0].isMeta &&
    messages[0].message.content === PTL_RETRY_MARKER
      ? messages.slice(1)
      : messages

  const groups = groupMessagesByApiRound(input)
  if (groups.length < 2) return null

  const tokenGap = getPromptTooLongTokenGap(ptlResponse)
  let dropCount: number
  if (tokenGap !== undefined) {
    let acc = 0
    dropCount = 0
    for (const g of groups) {
      acc += roughTokenCountEstimationForMessages(g)
      dropCount++
      if (acc >= tokenGap) break
    }
  } else {
    dropCount = Math.max(1, Math.floor(groups.length * 0.2))
  }

  dropCount = Math.min(dropCount, groups.length - 1)
  if (dropCount < 1) return null

  const sliced = groups.slice(dropCount).flat()
  // groupMessagesByApiRound puts the preamble in group 0 and starts every
  // subsequent group with an assistant message. Dropping group 0 leaves an
  // assistant-first sequence which the API rejects (first message must be
  // role=user). Prepend a synthetic user marker — ensureToolResultPairing
  // already handles any orphaned tool_results this creates.
  if (sliced[0]?.type === 'assistant') {
    return [
      createUserMessage({ content: PTL_RETRY_MARKER, isMeta: true }),
      ...sliced,
    ]
  }
  return sliced
}

export const ERROR_MESSAGE_PROMPT_TOO_LONG =
  'Conversation too long. Press esc twice to go up a few messages and try again.'
export const ERROR_MESSAGE_USER_ABORT = 'API Error: Request was aborted.'
export const ERROR_MESSAGE_INCOMPLETE_RESPONSE =
  'Compaction interrupted · This may be due to network issues — please try again.'

/**
 * Diagnosis context passed from autoCompactIfNeeded into the handover.
 * Lets the tengu_compact event disambiguate same-chain loops (H2) from
 * cross-agent (H1/H5) and manual-vs-auto (H3) compactions without joins.
 */
export type RecompactionInfo = {
  isRecompactionInChain: boolean
  turnsSincePreviousCompact: number
  previousCompactTurnId?: string
  autoCompactThreshold: number
  querySource?: QuerySource
}

/**
 * Merges user-supplied custom instructions with hook-provided instructions.
 * User instructions come first; hook instructions are appended.
 * Empty strings normalize to undefined.
 */
export function mergeHookInstructions(
  userInstructions: string | undefined,
  hookInstructions: string | undefined,
): string | undefined {
  if (!hookInstructions) return userInstructions || undefined
  if (!userInstructions) return hookInstructions
  return `${userInstructions}\n\n${hookInstructions}`
}

/**
 * Every stateless-scan carrier re-announces itself after compaction, diffed
 * against `scanMessages` ([] for a full compact, the kept tail for a partial
 * one). Each attachment type owns its own diff and re-arm; this keeps the two
 * compaction paths from drifting apart.
 */
export async function pushReAnnounceAttachments(
  target: AttachmentMessage[],
  context: ToolUseContext,
  scanMessages: Message[],
): Promise<void> {
  // Context-group ordering (same in attachments.ts and the runAgent.ts
  // turn-0 seed): assistant_mode, coordinator_mode, git_instructions,
  // deferred_tools_delta, the MCP pair (mcp_instructions_delta,
  // mcp_tools_delta), agent_listing_delta, then session_guidance (plus its
  // subagent twin) LAST — with the session-context insert, guidance and
  // context are the final two injections. assistant_mode and
  // coordinator_mode are main-thread-only: the seed omits them, compaction
  // re-announce does not, and their scans treat a post-compaction transcript
  // with no prior announcement as a full re-arm.
  for (const att of getAssistantModeAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of getCoordinatorModeAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of getGitInstructionsAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of await getDeferredToolsDeltaAttachment(
    context,
    scanMessages,
  )) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of getMcpInstructionsDeltaAttachment(
    context.options.mcpClients,
    context.options.tools,
    scanMessages,
  )) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of await getMcpToolsDeltaAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of getAgentListingDeltaAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
  // Guidance rides LAST in the group (see the ordering comment above): with
  // the session-context insert, guidance and context are the final two
  // injections. Subagent twin, same carrier type: silent on the main thread,
  // full re-arm in a worker's post-compaction transcript.
  for (const att of getSessionGuidanceAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
  for (const att of getSubagentGuidanceAttachment(context, scanMessages)) {
    target.push(createAttachmentMessage(att))
  }
}

export function addErrorNotificationIfNeeded(
  error: unknown,
  context: Pick<ToolUseContext, 'addNotification'>,
) {
  if (
    !hasExactErrorMessage(error, ERROR_MESSAGE_USER_ABORT) &&
    !hasExactErrorMessage(error, ERROR_MESSAGE_NOT_ENOUGH_MESSAGES)
  ) {
    context.addNotification?.({
      key: 'error-compacting-conversation',
      text: 'Error compacting conversation',
      priority: 'immediate',
      color: 'error',
    })
  }
}

export function createCompactCanUseTool(): CanUseToolFn {
  return async () => ({
    behavior: 'deny' as const,
    message: 'Tool use is not allowed during compaction',
    decisionReason: {
      type: 'other' as const,
      reason: 'compaction agent should only produce text summary',
    },
  })
}

/**
 * Add a text-delta stream event's size to the response-length channel the
 * spinner reads. The delta union's open-record variant blocks narrowing
 * `.text` to string after the type check, hence the cast.
 */
function countStreamedTextCharacters(
  streamEvent: DomainStreamEvent | undefined,
  setResponseLength: ToolUseContext['setResponseLength'] | undefined,
): void {
  if (
    streamEvent?.type === 'content_block_delta' &&
    streamEvent.delta?.type === 'text_delta'
  ) {
    const text = (streamEvent.delta as { text?: unknown }).text
    if (typeof text === 'string') {
      setResponseLength?.(length => length + text.length)
    }
  }
}

export async function streamCompactSummary({
  messages,
  summaryRequest,
  context,
  cacheSafeParams,
}: {
  messages: Message[]
  summaryRequest: UserMessage
  context: ToolUseContext
  cacheSafeParams: CacheSafeParams
}): Promise<AssistantMessage> {
  // Send keep-alive signals during compaction to prevent remote session
  // WebSocket idle timeouts from dropping bridge connections. Compaction
  // API calls can take 5-10+ seconds, during which no other messages
  // flow through the transport — without keep-alives, the server may
  // close the WebSocket for inactivity.
  // Two signals: (1) PUT /worker heartbeat via sessionActivity, and
  // (2) re-emit 'compacting' status so the SDK event stream stays active
  // and the server doesn't consider the session stale.
  const activityInterval = isSessionActivityTrackingActive()
    ? setInterval(
        (statusSetter?: (status: 'compacting' | null) => void) => {
          sendSessionActivitySignal()
          statusSetter?.('compacting')
        },
        30_000,
        context.setSDKStatus,
      )
    : undefined

  try {
    // Use forked agent to reuse the main conversation's cached prefix
    // (system prompt, tools, context messages). Falls back to regular
    // streaming path on failure.
    try {
      // DO NOT set maxOutputTokens here. The fork piggybacks on the main thread's
      // prompt cache by sending identical cache-key params (system, tools, model,
      // messages prefix, thinking config). Setting maxOutputTokens would clamp
      // budget_tokens via Math.min(budget, maxOutputTokens-1) in claude.ts,
      // creating a thinking config mismatch that invalidates the cache.
      // The streaming fallback path (below) can safely set maxOutputTokensOverride
      // since it doesn't share cache with the main thread.
      const result = await runForkedAgent({
        promptMessages: [summaryRequest],
        cacheSafeParams,
        canUseTool: createCompactCanUseTool(),
        querySource: 'compact',
        forkLabel: 'compact',
        maxTurns: 1,
        skipCacheWrite: true,
        // Pass the compact context's abortController so user Esc aborts the
        // fork — same signal the streaming fallback uses at
        // `signal: context.abortController.signal` below.
        overrides: { abortController: context.abortController },
        // Feed the spinner's response-length channel with the summary's
        // decode progress, exactly as the fallback loop does below —
        // without this the compact row shows no tokens and no tok/s while
        // the fork streams.
        onStreamEvent: event =>
          countStreamedTextCharacters(event.event, context.setResponseLength),
      })
      const assistantMsg = getLastAssistantMessage(result.messages)
      const assistantText = assistantMsg
        ? getAssistantMessageText(assistantMsg)
        : null
      // Guard isApiErrorMessage: query() catches API errors (including
      // APIUserAbortError on ESC) and yields them as synthetic assistant
      // messages. Without this check, an aborted compact "succeeds" with
      // "Request was aborted." as the summary — the text doesn't start with
      // "API Error" so the caller's startsWithApiErrorPrefix guard misses it.
      if (assistantMsg && assistantText && !assistantMsg.isApiErrorMessage) {
        // Skip success logging for PTL error text — it's returned so the
        // caller's retry loop catches it, but it's not a successful summary.
        return assistantMsg
      }
      logForDebugging(
        `Compact cache sharing: no text in response, falling back. Response: ${jsonStringify(assistantMsg)}`,
        { level: 'warn' },
      )
    } catch (error) {
      logError(error)
    }

    // Regular streaming path (fallback when cache sharing fails)
    const maxAttempts =
      (getInitialSettings()?.compactStreamingRetry ?? true)
        ? MAX_COMPACT_STREAMING_RETRIES
        : 1

    const identity = getConversationIdentity(context)
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let hasStartedStreaming = false
      let response: AssistantMessage | undefined
      context.setResponseLength?.(() => 0)

      const streamingGen = queryModelWithStreaming({
        messages: normalizeMessagesForAPI(
          stripImagesFromMessages(
            stripReinjectedAttachments([
              ...getMessagesAfterCompactBoundary(messages),
              summaryRequest,
            ]),
          ),
          context.options.tools,
        ),
        systemPrompt: asSystemPrompt([
          'You are a helpful AI assistant tasked with summarizing conversations.',
        ]),
        thinkingConfig: { type: 'disabled' as const },
        tools: [FileReadTool],
        signal: context.abortController.signal,
        options: {
          async getToolPermissionContext() {
            const appState = context.getAppState()
            return appState.toolPermissionContext
          },
          model: context.options.mainLoopModel,
          toolChoice: undefined,
          isNonInteractiveSession: context.options.isNonInteractiveSession,
          hasAppendSystemPrompt: !!context.options.appendSystemPrompt,
          maxOutputTokensOverride: Math.min(
            COMPACT_MAX_OUTPUT_TOKENS,
            getModelMaxOutputTokens(context.options.mainLoopModel),
          ),
          querySource: 'compact',
          agents: context.options.agentDefinitions.activeAgents,
          effortValue: context.effortOverride,
          conversationId: String(identity.conversationId),
          cacheKey: identity.cacheKey,
        },
      })
      const streamIter = streamingGen[Symbol.asyncIterator]()
      let next = await streamIter.next()

      while (!next.done) {
        const event = next.value

        if (
          !hasStartedStreaming &&
          event.type === 'stream_event' &&
          event.event.type === 'content_block_start' &&
          event.event.content_block.type === 'text'
        ) {
          hasStartedStreaming = true
          context.setStreamMode?.('responding')
        }

        if (event.type === 'stream_event') {
          countStreamedTextCharacters(event.event, context.setResponseLength)
        }

        if (event.type === 'assistant') {
          response = event
        }

        next = await streamIter.next()
      }

      if (response) {
        return response
      }

      if (attempt < maxAttempts) {
        await sleep(getRetryDelay(attempt), context.abortController.signal, {
          abortError: () => new DomainUserAbortError(),
        })
        continue
      }

      logForDebugging(
        `Compact streaming failed after ${attempt} attempts. hasStartedStreaming=${hasStartedStreaming}`,
        { level: 'error' },
      )
      throw new Error(ERROR_MESSAGE_INCOMPLETE_RESPONSE)
    }

    // This should never be reached due to the throw above, but TypeScript needs it
    throw new Error(ERROR_MESSAGE_INCOMPLETE_RESPONSE)
  } finally {
    clearInterval(activityInterval)
  }
}

/**
 * Creates attachment messages for recently accessed files to restore them after compaction.
 * This prevents the model from having to re-read files that were recently accessed.
 * Re-reads files using FileReadTool to get fresh content with proper validation.
 * Files are selected based on recency, but constrained by both file count and token budget limits.
 *
 */
export async function createPostCompactFileAttachments(
  readFileState: Record<string, { content: string; timestamp: number }>,
  toolUseContext: ToolUseContext,
  maxFiles: number,
): Promise<AttachmentMessage[]> {
  const recentFiles = Object.entries(readFileState)
    .map(([filename, state]) => ({ filename, ...state }))
    .filter(
      file =>
        !shouldExcludeFromPostCompactRestore(
          file.filename,
          toolUseContext.agentId,
        ),
    )
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, maxFiles)

  const results = await Promise.all(
    recentFiles.map(async file => {
      const attachment = await generateFileAttachment(
        file.filename,
        {
          ...toolUseContext,
          fileReadingLimits: {
            maxTokens: POST_COMPACT_MAX_TOKENS_PER_FILE,
          },
        },
        'tengu_post_compact_file_restore_success',
        'tengu_post_compact_file_restore_error',
        'compact',
      )
      return attachment ? createAttachmentMessage(attachment) : null
    }),
  )

  let usedTokens = 0
  return results.filter((result): result is AttachmentMessage => {
    if (result === null) {
      return false
    }
    const attachmentTokens = roughTokenCountEstimation(jsonStringify(result))
    if (usedTokens + attachmentTokens <= POST_COMPACT_TOKEN_BUDGET) {
      usedTokens += attachmentTokens
      return true
    }
    return false
  })
}

export function createPlanAttachmentIfNeeded(
  agentId?: AgentId,
): AttachmentMessage | null {
  const planContent = getPlan(agentId)

  if (!planContent) {
    return null
  }

  const planFilePath = getPlanFilePath(agentId)

  return createAttachmentMessage({
    type: 'plan_file_reference',
    planFilePath,
    planContent,
  })
}

/**
 * Creates an attachment for invoked skills to preserve their content across compaction.
 * Only includes skills scoped to the given agent (or main session when agentId is null/undefined).
 * This ensures skill guidelines remain available after the conversation is summarized
 * without leaking skills from other agent contexts.
 */
export function createSkillAttachmentIfNeeded(
  agentId?: string,
): AttachmentMessage | null {
  const invokedSkills = getInvokedSkillsForAgent(agentId)

  if (invokedSkills.size === 0) {
    return null
  }

  // Sorted most-recent-first so budget pressure drops the least-relevant skills.
  // Per-skill truncation keeps the head of each file (where setup/usage
  // instructions typically live) rather than dropping whole skills.
  let usedTokens = 0
  const skills = Array.from(invokedSkills.values())
    .sort((a, b) => b.invokedAt - a.invokedAt)
    .map(skill => ({
      name: skill.skillName,
      path: skill.skillPath,
      content: truncateToTokens(
        skill.content,
        POST_COMPACT_MAX_TOKENS_PER_SKILL,
      ),
    }))
    .filter(skill => {
      const tokens = roughTokenCountEstimation(skill.content)
      if (usedTokens + tokens > POST_COMPACT_SKILLS_TOKEN_BUDGET) {
        return false
      }
      usedTokens += tokens
      return true
    })

  if (skills.length === 0) {
    return null
  }

  return createAttachmentMessage({
    type: 'invoked_skills',
    skills,
  })
}

/**
 * Creates a plan_mode attachment if the user is currently in plan mode.
 * This ensures the model continues to operate in plan mode after compaction
 * (otherwise it would lose the plan mode instructions since those are
 * normally only injected on tool-use turns via getAttachmentMessages).
 */
export async function createPlanModeAttachmentIfNeeded(
  context: ToolUseContext,
): Promise<AttachmentMessage | null> {
  const appState = context.getAppState()
  if (appState.toolPermissionContext.mode !== 'plan') {
    return null
  }

  const planFilePath = getPlanFilePath(context.agentId)
  const planExists = getPlan(context.agentId) !== null

  return createAttachmentMessage({
    type: 'plan_mode',
    reminderType: 'full',
    isSubAgent: !!context.agentId,
    planFilePath,
    planExists,
    renderContext: snapshotPlanModeRenderContext(),
  })
}

/**
 * Creates attachments for background tasks so the model knows about them
 * after compaction. Compaction eats the spawn tool_result rows, so without
 * this re-announce the post-compact context has no record that a task is
 * still running — the model would re-spawn duplicates or claim the task
 * never existed. Covers every background task kind the compacting thread
 * owns: background agents (running, or completed with the result still
 * unretrieved), backgrounded shell commands and monitors. Tasks owned by
 * other agents are skipped — their spawn records live in those agents'
 * contexts, not in this one.
 */
export async function createBackgroundTaskAttachmentsIfNeeded(
  context: ToolUseContext,
): Promise<AttachmentMessage[]> {
  const appState = context.getAppState()
  return Object.values(appState.tasks)
    .filter(task => isPostCompactAnnounceTarget(task, context.agentId))
    .map(task => createTaskStatusAttachmentMessage(task))
}

function isPostCompactAnnounceTarget(
  task: TaskState,
  threadAgentId: AgentId | undefined,
): boolean {
  if (isLocalShellTask(task)) {
    // Only the compacting thread's own backgrounded shells: the spawn
    // tool_result this compaction eats belonged to that thread. Foreground
    // shells are excluded — their tool_result is still pending and will be
    // delivered into the post-compact context when the command finishes.
    return (
      task.agentId === threadAgentId &&
      task.status === 'running' &&
      task.isBackgrounded === true
    )
  }
  if (task.type === 'local_agent') {
    if (task.retrieved || task.status === 'pending') return false
    // The agent's own task entry is never announced to itself.
    if (task.agentId === threadAgentId) return false
    // Main thread (threadAgentId undefined) owns every agent row — same
    // scoping BackgroundTaskList uses. A subagent owns only the agents it
    // spawned; foreign agents' spawn records aren't in its context anyway.
    return threadAgentId === undefined || task.parentAgentId === threadAgentId
  }
  if (task.type === 'monitor_mcp') {
    // External monitors carry no agent stamp; only the main thread ever
    // announced them, so only the main thread re-announces.
    return threadAgentId === undefined && task.status === 'running'
  }
  // Dream tasks are self-managed housekeeping, never model-spawned work.
  return false
}

function createTaskStatusAttachmentMessage(task: TaskState): AttachmentMessage {
  const isAgent = task.type === 'local_agent'
  return createAttachmentMessage({
    type: 'task_status',
    taskId: isAgent ? (task as LocalAgentTaskState).agentId : task.id,
    taskType: task.type,
    status: task.status,
    description: task.description,
    deltaSummary: isAgent
      ? task.status === 'running'
        ? ((task as LocalAgentTaskState).progress?.summary ?? null)
        : ((task as LocalAgentTaskState).error ?? null)
      : null,
    outputFilePath: isAgent
      ? getTaskOutputPath((task as LocalAgentTaskState).agentId)
      : task.outputFile,
    ...(isLocalShellTask(task)
      ? { command: task.command, kind: task.kind ?? 'bash' }
      : {}),
  })
}

const SKILL_TRUNCATION_MARKER =
  '\n\n[... skill content truncated for compaction; use Read on the skill path if you need the full text]'

/**
 * Truncate content to roughly maxTokens, keeping the head. roughTokenCountEstimation
 * uses ~4 chars/token (its default bytesPerToken), so char budget = maxTokens * 4
 * minus the marker so the result stays within budget. Marker tells the model it
 * can Read the full file if needed.
 */
function truncateToTokens(content: string, maxTokens: number): string {
  if (roughTokenCountEstimation(content) <= maxTokens) {
    return content
  }
  const charBudget = maxTokens * 4 - SKILL_TRUNCATION_MARKER.length
  return content.slice(0, charBudget) + SKILL_TRUNCATION_MARKER
}

function shouldExcludeFromPostCompactRestore(
  filename: string,
  agentId?: AgentId,
): boolean {
  const normalizedFilename = expandPath(filename)
  try {
    const planFilePath = expandPath(getPlanFilePath(agentId))
    if (normalizedFilename === planFilePath) {
      return true
    }
  } catch {}

  // Exclude all types of claude.md files, including child directory memory
  // files (.freecode/rules/*.md, etc.)
  if (isMemoryFilePath(normalizedFilename)) {
    return true
  }

  return false
}
