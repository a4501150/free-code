// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import type {
  DomainToolResultBlockParam,
  DomainToolUseBlock,
} from './types/domain.js'
import {
  calculateTokenWarningState,
  type AutoCompactTrackingState,
} from './services/compact/autoCompact.js'
import { buildPostCompactMessages } from './services/compact/compact.js'
import { ImageSizeError } from './utils/imageValidation.js'
import { ImageResizeError } from './utils/imageResizer.js'
import {
  findToolByName,
  type CanUseToolFn,
  type ToolUseContext,
} from './Tool.js'
import { asSystemPrompt, type SystemPrompt } from './utils/systemPromptType.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  RequestStartEvent,
  StreamEvent,
  ToolUseSummaryMessage,
  UserMessage,
  TombstoneMessage,
} from './types/message.js'
import { logError } from './utils/log.js'
import { PROMPT_TOO_LONG_ERROR_MESSAGE } from './services/api/errors.js'
import { logAntError, logForDebugging } from './utils/debug.js'
import {
  createUserMessage,
  createUserInterruptionMessage,
  normalizeMessagesForAPI,
  createSystemMessage,
  createAssistantAPIErrorMessage,
  getMessagesAfterCompactBoundary,
  createToolUseSummaryMessage,
} from './utils/messages.js'
import { generateToolUseSummary } from './services/toolUseSummary/toolUseSummaryGenerator.js'
import {
  formatUserContextMessageContent,
  insertUserContextFromSnapshot,
  mergeUserContextRowAtAnchor,
} from './utils/contextInjection.js'
import { getEnvContext } from './context.js'
import {
  contextToOrderedEntries,
  createAttachmentMessage,
  filterDuplicateMemoryAttachments,
  getAgentPendingMessageCount,
  getAttachmentMessages,
  getUserContextDeltaAttachment,
  scanUserContextAttachments,
  startRelevantMemoryPrefetch,
  type Attachment,
  type UserContextDomain,
} from './utils/attachments.js'
import {
  remove as removeFromQueue,
  getCommandsByMaxPriority,
  isAgentAddressedCommand,
  isSlashCommand,
  someCommand,
} from './utils/messageQueueManager.js'
import type { QueuedCommand } from './types/textInputTypes.js'
import { getRunningOwnedShellTasks } from './tasks/ownership.js'
import {
  classifyPollTurn,
  POLL_BRAKE_THRESHOLD,
  waitForPollBrake,
} from './utils/task/pollBrake.js'
import { notifyCommandLifecycle } from './utils/commandLifecycle.js'
import { headlessProfilerCheckpoint } from './utils/headlessProfiler.js'
import { getRuntimeMainLoopModel } from './utils/model/model.js'
import {
  doesMostRecentAssistantMessageExceed200k,
  finalContextTokensFromLastResponse,
  tokenCountWithEstimation,
} from './utils/tokens.js'
import { executePostSamplingHooks } from './utils/hooks/postSamplingHooks.js'
import { executeStopFailureHooks } from './utils/hooks.js'
import type { QuerySource } from './constants/querySource.js'
import { createDumpPromptsFetch } from './services/api/dumpPrompts.js'
import { StreamingToolExecutor } from './services/tools/StreamingToolExecutor.js'
import { queryCheckpoint } from './utils/queryProfiler.js'
import { runTools } from './services/tools/toolOrchestration.js'
import { applyToolResultBudget } from './utils/toolResultStorage.js'
import { recordContentReplacement } from './utils/sessionStorage.js'
import { handleStopHooks } from './query/stopHooks.js'
import { buildQueryConfig } from './query/config.js'
import { productionDeps, type QueryDeps } from './query/deps.js'
import type { Terminal, Continue } from './query/transitions.js'
import { count } from './utils/array.js'
import { isFinishRunToolUse } from './tools/FinishRunTool/constants.js'

const STREAM_RECOVERY_MAX_ATTEMPTS = 25

function* yieldMissingToolResultBlocks(
  assistantMessages: AssistantMessage[],
  errorMessage: string,
) {
  for (const assistantMessage of assistantMessages) {
    const toolUseBlocks = assistantMessage.message.content.filter(
      content => content.type === 'tool_use',
    ) as DomainToolUseBlock[]

    for (const toolUse of toolUseBlocks) {
      yield createUserMessage({
        content: [
          {
            type: 'tool_result',
            content: errorMessage,
            is_error: true,
            tool_use_id: toolUse.id,
          },
        ],
        toolUseResult: errorMessage,
        sourceToolAssistantUUID: assistantMessage.uuid,
      })
    }
  }
}

/**
 * The rules follow:
 * 1. A message that contains a thinking or redacted_thinking block must be part of a query whose max_thinking_length > 0
 * 2. A thinking block may not be the last message in a block
 * 3. Thinking blocks must be preserved for the duration of an assistant trajectory (a single turn, or if that turn includes a tool_use block then also its subsequent tool_result and the following assistant message)
 */
export type QueryParams = {
  messages: Message[]
  systemPrompt: SystemPrompt
  userContext: { [k: string]: string }
  systemContext: { [k: string]: string }
  canUseTool: CanUseToolFn
  toolUseContext: ToolUseContext
  querySource: QuerySource
  maxOutputTokensOverride?: number
  maxTurns?: number
  // Subagent strict-end_turn mode: skip the stop-hook pass on implicit ends
  // (runAgent re-enters query and fires SubagentStop once at true completion
  // instead — per-round firing would spam hooks once per reminder round).
  skipStopHooks?: boolean
  skipCacheWrite?: boolean
  // API task_budget (output_config.task_budget, beta task-budgets-2026-03-13).
  // `total` is the
  // budget for the whole agentic turn; `remaining` is computed per iteration
  // from cumulative API usage. See configureTaskBudgetParams in claude.ts.
  taskBudget?: { total: number }
  deps?: QueryDeps
}

type State = {
  messages: Message[]
  toolUseContext: ToolUseContext
  autoCompactTracking: AutoCompactTrackingState | undefined
  pendingToolUseSummary: Promise<ToolUseSummaryMessage | null> | undefined
  stopHookActive: boolean | undefined
  turnCount: number
  streamRecoveryCount: number
  // Why the previous iteration continued. Undefined on first iteration.
  // Lets tests assert recovery paths fired without inspecting message contents.
  transition: Continue | undefined
}

export async function* query(
  params: QueryParams,
): AsyncGenerator<
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage,
  Terminal
> {
  const consumedCommandUuids: string[] = []
  const terminal = yield* queryLoop(params, consumedCommandUuids)
  // Only reached if queryLoop returned normally. Skipped on throw (error
  // propagates through yield*) and on .return() (Return completion closes
  // both generators). This gives the same asymmetric started-without-completed
  // signal as print.ts's drainCommandQueue when the turn fails.
  for (const uuid of consumedCommandUuids) {
    notifyCommandLifecycle(uuid, 'completed')
  }
  return terminal
}

async function* queryLoop(
  params: QueryParams,
  consumedCommandUuids: string[],
): AsyncGenerator<
  | StreamEvent
  | RequestStartEvent
  | Message
  | TombstoneMessage
  | ToolUseSummaryMessage,
  Terminal
> {
  // Immutable params — never reassigned during the query loop.
  const {
    systemPrompt,
    userContext,
    systemContext,
    canUseTool,
    querySource,
    maxTurns,
    skipStopHooks,
    skipCacheWrite,
  } = params
  const deps = params.deps ?? productionDeps()

  // Mutable cross-iteration state. The loop body destructures this at the top
  // of each iteration so reads stay bare-name (`messages`, `toolUseContext`).
  // Continue sites write `state = { ... }` instead of 9 separate assignments.
  let state: State = {
    messages: params.messages,
    toolUseContext: params.toolUseContext,
    autoCompactTracking: undefined,
    stopHookActive: undefined,
    turnCount: 1,
    streamRecoveryCount: 0,
    pendingToolUseSummary: undefined,
    transition: undefined,
  }

  // task_budget.remaining tracking across compaction boundaries. Undefined
  // until first compact fires — while context is uncompacted the server can
  // see the full history and handles the countdown from {total} itself. After a compact, the server sees
  // only the summary and would under-count spend; remaining tells it the
  // pre-compact final window that got summarized away. Cumulative across
  // multiple compacts: each subtracts the final context at that compact's
  // trigger point. Loop-local (not on State) to avoid touching the 7 continue
  // sites.
  let taskBudgetRemaining: number | undefined = undefined
  // Consecutive pure-poll turns while owning running background tasks
  // (BackgroundTaskList, Read on task output, short sleeps/tail/ps/no-ops).
  // Resets on any forward work or task-completion wake (see pollBrake.ts).
  let consecutivePollTurns = 0

  // Snapshot immutable env/statsig/session state once at entry. See QueryConfig
  // for what's included and why feature() gates are intentionally excluded.
  const config = buildQueryConfig()

  // Fired once per user turn — the prompt is invariant across loop iterations,
  // so per-iteration firing would ask sideQuery the same question N times.
  // Consume point polls settledAt (never blocks). `using` disposes on all
  // generator exit paths — see MemoryPrefetch for dispose/telemetry semantics.
  using pendingMemoryPrefetch = startRelevantMemoryPrefetch(
    state.messages,
    state.toolUseContext,
  )

  // eslint-disable-next-line no-constant-condition
  while (true) {
    // Destructure state at the top of each iteration. toolUseContext alone
    // is reassigned within an iteration (queryTracking, messages updates);
    // the rest are read-only between continue sites.
    let { toolUseContext } = state
    const {
      messages,
      autoCompactTracking,
      pendingToolUseSummary,
      stopHookActive,
      turnCount,
      streamRecoveryCount,
    } = state

    yield { type: 'stream_request_start' }

    queryCheckpoint('query_fn_entry')

    if (!toolUseContext.agentId) {
      headlessProfilerCheckpoint('query_started')
    }

    const queryTracking = toolUseContext.queryTracking
      ? {
          chainId: toolUseContext.queryTracking.chainId,
          depth: toolUseContext.queryTracking.depth + 1,
        }
      : {
          chainId: deps.uuid(),
          depth: 0,
        }

    const queryChainIdForAnalytics = queryTracking.chainId

    toolUseContext = {
      ...toolUseContext,
      queryTracking,
    }

    let messagesForQuery = [...getMessagesAfterCompactBoundary(messages)]

    let tracking = autoCompactTracking

    // Enforce per-message budget on aggregate tool result size. Operates
    // purely by tool_use_id (never inspects content), so replacement is
    // invisible downstream and byte-stable on replay. No-ops when
    // contentReplacementState is undefined (feature off).
    // Persist only for querySources that read records back on resume: agentId
    // routes to sidechain file (AgentTool resume) or session file (/resume).
    // Ephemeral runForkedAgent callers (agent_summary etc.) don't persist.
    const persistReplacements =
      querySource.startsWith('agent:') ||
      querySource.startsWith('repl_main_thread')
    messagesForQuery = await applyToolResultBudget(
      messagesForQuery,
      toolUseContext.contentReplacementState,
      persistReplacements
        ? records =>
            void recordContentReplacement(
              records,
              toolUseContext.agentId,
            ).catch(logError)
        : undefined,
      new Set(
        toolUseContext.options.tools
          .filter(t => !Number.isFinite(t.maxResultSizeChars))
          .map(t => t.name),
      ),
    )

    const fullSystemPrompt = asSystemPrompt(systemPrompt)

    queryCheckpoint('query_autocompact_start')
    const { compactionResult, consecutiveFailures } = await deps.autocompact(
      messagesForQuery,
      toolUseContext,
      {
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        forkContextMessages: messagesForQuery,
      },
      querySource,
      tracking,
    )
    queryCheckpoint('query_autocompact_end')

    if (compactionResult) {
      // task_budget: capture pre-compact final context window before
      // messagesForQuery is replaced with postCompactMessages below.
      // iterations[-1] is the authoritative final window (post server tool
      // loops).
      if (params.taskBudget) {
        const preCompactContext =
          finalContextTokensFromLastResponse(messagesForQuery)
        taskBudgetRemaining = Math.max(
          0,
          (taskBudgetRemaining ?? params.taskBudget.total) - preCompactContext,
        )
      }

      // Reset on every compact so turnCounter/turnId reflect the MOST RECENT
      // compact. recompactionInfo (autoCompact.ts) already captured the
      // old values for turnsSincePreviousCompact/previousCompactTurnId before
      // the call, so this reset doesn't lose those.
      tracking = {
        compacted: true,
        turnId: deps.uuid(),
        turnCounter: 0,
        consecutiveFailures: 0,
      }

      const postCompactMessages = buildPostCompactMessages(compactionResult)

      for (const message of postCompactMessages) {
        yield message
      }

      messagesForQuery = postCompactMessages
    } else if (consecutiveFailures !== undefined) {
      // Autocompact failed — propagate failure count so the circuit breaker
      // can stop retrying on the next iteration.
      tracking = {
        ...(tracking ?? { compacted: false, turnId: '', turnCounter: 0 }),
        consecutiveFailures,
      }
    }

    // Authoritative sync point: messagesForQuery may have been re-sliced at
    // the compact boundary, budget-trimmed, or replaced by post-compact
    // messages above. Consumers (toolExecution, permission dialogs) read
    // context.messages, so the creator-seeded array is only ever a
    // placeholder until this line runs each loop iteration.
    toolUseContext = {
      ...toolUseContext,
      messages: messagesForQuery,
    }

    const assistantMessages: AssistantMessage[] = []
    const toolResults: (UserMessage | AttachmentMessage)[] = []
    // @see https://docs.claude.com/en/docs/build-with-claude/tool-use
    // Note: stop_reason === 'tool_use' is unreliable -- it's not always set correctly.
    // Set during streaming whenever a tool_use block arrives — the sole
    // loop-exit signal. If false after streaming, we're done (modulo stop-hook retry).
    const toolUseBlocks: DomainToolUseBlock[] = []
    let needsFollowUp = false

    queryCheckpoint('query_setup_start')
    const useStreamingToolExecution = config.gates.streamingToolExecution
    let streamingToolExecutor = useStreamingToolExecution
      ? new StreamingToolExecutor(
          toolUseContext.options.tools,
          canUseTool,
          toolUseContext,
        )
      : null

    const appState = toolUseContext.getAppState()
    const permissionMode = appState.toolPermissionContext.mode
    let currentModel = getRuntimeMainLoopModel({
      permissionMode,
      mainLoopModel: toolUseContext.options.mainLoopModel,
      exceeds200kTokens:
        permissionMode === 'plan' &&
        doesMostRecentAssistantMessageExceed200k(messagesForQuery),
    })

    queryCheckpoint('query_setup_end')

    // Environment facts (cwd, model, platform, git status, scratchpad) ride in
    // the user-context message — inserted ahead of the first real user
    // message, after the session-context attachment group — rather than the
    // system prompt. The yielded snapshot attachment rows are placed at that
    // same anchor (see mergeUserContextRowAtAnchor) so the transcript position
    // matches the wire position. Keeping
    // the system prompt free of session-scoped bytes is what lets it stay
    // byte-identical across sessions and projects, so a new session reads the
    // cached prefix instead of writing it. See the caching notes in CLAUDE.md.
    //
    // One snapshot/delta pair per domain, so a change in one domain never
    // re-announces another's bytes. Canonical domain order: memories, system,
    // env.
    const envValue = await getEnvContext(
      currentModel,
      Array.from(
        appState.toolPermissionContext.additionalWorkingDirectories.keys(),
      ),
    )
    const contextDomains: Array<{
      domain: UserContextDomain
      context: { [k: string]: string }
    }> = [
      { domain: 'memories', context: userContext },
      { domain: 'system', context: systemContext },
      { domain: 'env', context: { env: envValue } },
    ]

    // Persist each domain's rendered context as the conversation baseline.
    // Later requests reuse its bytes and announce only changes near the
    // message tail. One transcript scan serves all domains; a pre-domain
    // merged snapshot (--resume of an old transcript) covers every domain
    // and is replayed verbatim exactly once.
    const scan = scanUserContextAttachments(messagesForQuery)
    const prependBlocks: string[] = []
    let legacyReplayed = false
    for (const { domain, context } of contextDomains) {
      const existing = scan.snapshotFor(domain)
      if (existing) {
        if (existing.domain !== undefined || !legacyReplayed) {
          prependBlocks.push(existing.renderedContent)
          legacyReplayed = legacyReplayed || existing.domain === undefined
        }
        const delta = getUserContextDeltaAttachment(
          scan,
          contextToOrderedEntries(context),
          domain,
        )
        if (delta.length > 0) {
          const deltaMsg = createAttachmentMessage(delta[0]!)
          messagesForQuery = [...messagesForQuery, deltaMsg]
          yield deltaMsg
        }
        continue
      }
      const freshEntries = contextToOrderedEntries(context)
      const rendered = formatUserContextMessageContent(context)
      if (rendered) {
        const snapshotAttachment: Attachment = {
          type: 'user_context_snapshot',
          domain,
          renderedContent: rendered,
          entries: freshEntries,
        }
        const snapshotMsg = createAttachmentMessage(snapshotAttachment)
        messagesForQuery = mergeUserContextRowAtAnchor(
          messagesForQuery,
          snapshotMsg,
        )
        yield snapshotMsg
        prependBlocks.push(rendered)
      }
    }
    const prependContent =
      prependBlocks.length > 0 ? prependBlocks.join('\n') : null

    // Create fetch wrapper once per query session to avoid memory retention.
    // Each call to createDumpPromptsFetch creates a closure that captures the request body.
    // Creating it once means only the latest request body is retained (~700KB),
    // instead of all request bodies from the session (~500MB for long sessions).
    // Note: agentId is effectively constant during a query() call - it only changes
    // between queries (e.g., /clear command or session resume).
    const dumpPromptsFetch = createDumpPromptsFetch(
      toolUseContext.agentId ?? config.sessionId,
    )

    // Block if estimated tokens exceed the configured context window.
    // Skip compact/session_memory forked agents — they inherit the full
    // conversation and need to run to reduce it.
    if (querySource !== 'compact' && querySource !== 'session_memory') {
      const { isAtBlockingLimit } = calculateTokenWarningState(
        tokenCountWithEstimation(messagesForQuery),
        toolUseContext.options.mainLoopModel,
      )
      if (isAtBlockingLimit) {
        yield createAssistantAPIErrorMessage({
          content: PROMPT_TOO_LONG_ERROR_MESSAGE,
          error: 'invalid_request',
        })
        return { reason: 'blocking_limit' }
      }
    }

    queryCheckpoint('query_api_loop_start')
    let streamingFallbackOccured = false
    let streamingRecoveryOccured = false
    const streamingRecoveryMessageUUIDs = new Set<string>()
    try {
      queryCheckpoint('query_api_streaming_start')
      for await (const message of deps.callModel({
        messages: prependContent
          ? insertUserContextFromSnapshot(messagesForQuery, prependContent)
          : messagesForQuery,
        systemPrompt: fullSystemPrompt,
        thinkingConfig: toolUseContext.options.thinkingConfig,
        tools: toolUseContext.options.tools,
        signal: toolUseContext.abortController.signal,
        options: {
          async getToolPermissionContext() {
            const appState = toolUseContext.getAppState()
            return appState.toolPermissionContext
          },
          model: currentModel,
          fastMode: appState.fastMode,
          toolChoice: undefined,
          isNonInteractiveSession:
            toolUseContext.options.isNonInteractiveSession,
          onStreamingFallback: () => {
            streamingFallbackOccured = true
          },
          onStreamingRecovery: messages => {
            if (streamRecoveryCount >= STREAM_RECOVERY_MAX_ATTEMPTS) {
              return false
            }
            streamingRecoveryOccured = true
            for (const message of messages) {
              streamingRecoveryMessageUUIDs.add(message.uuid)
            }
            return true
          },
          querySource,
          agents: toolUseContext.options.agentDefinitions.activeAgents,
          allowedAgentTypes:
            toolUseContext.options.agentDefinitions.allowedAgentTypes,
          hasAppendSystemPrompt: !!toolUseContext.options.appendSystemPrompt,
          maxOutputTokensOverride: params.maxOutputTokensOverride,
          fetchOverride: dumpPromptsFetch,
          queryTracking,
          effortValue: toolUseContext.effortOverride,
          skipCacheWrite,
          agentId: toolUseContext.agentId,
          addNotification: toolUseContext.addNotification,
          ...(params.taskBudget && {
            taskBudget: {
              total: params.taskBudget.total,
              ...(taskBudgetRemaining !== undefined && {
                remaining: taskBudgetRemaining,
              }),
            },
          }),
        },
      })) {
        // We won't use the tool_calls from the first attempt
        // We could.. but then we'd have to merge assistant messages
        // with different ids and double up on full the tool_results
        if (streamingFallbackOccured) {
          // Yield tombstones for orphaned messages so they're removed from UI and transcript.
          // These partial messages (especially thinking blocks) have invalid signatures
          // that would cause "thinking blocks cannot be modified" API errors.
          for (const msg of assistantMessages) {
            yield { type: 'tombstone' as const, message: msg }
          }

          assistantMessages.length = 0
          toolResults.length = 0
          toolUseBlocks.length = 0
          needsFollowUp = false

          // Discard pending results from the failed streaming attempt and create
          // a fresh executor. This prevents orphan tool_results (with old tool_use_ids)
          // from being yielded after the fallback response arrives.
          if (streamingToolExecutor) {
            streamingToolExecutor.discard()
            streamingToolExecutor = new StreamingToolExecutor(
              toolUseContext.options.tools,
              canUseTool,
              toolUseContext,
            )
          }
          streamingFallbackOccured = false
        }
        // Backfill tool_use inputs on a cloned message before yield so
        // SDK stream output and transcript serialization see legacy/derived
        // fields. The original `message` is left untouched for
        // assistantMessages.push below — it flows back to the API and
        // mutating it would break prompt caching (byte mismatch).
        let yieldMessage: typeof message = message
        if (message.type === 'assistant') {
          let clonedContent: typeof message.message.content | undefined
          for (let i = 0; i < message.message.content.length; i++) {
            const block = message.message.content[i]!
            if (
              block.type === 'tool_use' &&
              typeof block.input === 'object' &&
              block.input !== null
            ) {
              const tool = findToolByName(
                toolUseContext.options.tools,
                block.name,
              )
              if (tool?.backfillObservableInput) {
                const originalInput = block.input as Record<string, unknown>
                const inputCopy = { ...originalInput }
                tool.backfillObservableInput(inputCopy)
                // Only yield a clone when backfill ADDED fields; skip if
                // it only OVERWROTE existing ones (e.g. file tools
                // expanding file_path). Overwrites change the serialized
                // transcript and break VCR fixture hashes on resume,
                // while adding nothing the SDK stream needs — hooks get
                // the expanded path via toolExecution.ts separately.
                const addedFields = Object.keys(inputCopy).some(
                  k => !(k in originalInput),
                )
                if (addedFields) {
                  clonedContent ??= [...message.message.content]
                  clonedContent[i] = { ...block, input: inputCopy }
                }
              }
            }
          }
          if (clonedContent) {
            yieldMessage = {
              ...message,
              message: { ...message.message, content: clonedContent },
            }
          }
        }
        yield yieldMessage
        if (message.type === 'assistant') {
          assistantMessages.push(message)

          const msgDomainToolUseBlocks = message.message.content.filter(
            content => content.type === 'tool_use',
          ) as DomainToolUseBlock[]
          if (msgDomainToolUseBlocks.length > 0) {
            toolUseBlocks.push(...msgDomainToolUseBlocks)
            needsFollowUp = true
          }

          if (
            streamingToolExecutor &&
            !toolUseContext.abortController.signal.aborted
          ) {
            for (const toolBlock of msgDomainToolUseBlocks) {
              streamingToolExecutor.addTool(
                toolBlock as DomainToolUseBlock,
                message,
              )
            }
          }
        }

        if (
          streamingToolExecutor &&
          !toolUseContext.abortController.signal.aborted
        ) {
          for (const result of streamingToolExecutor.getCompletedResults()) {
            if (result.message) {
              yield result.message
              toolResults.push(
                ...normalizeMessagesForAPI(
                  [result.message],
                  toolUseContext.options.tools,
                ).filter(_ => _.type === 'user'),
              )
            }
          }
        }
      }
      if (streamingRecoveryOccured) {
        const confirmedMessages = assistantMessages.filter(message =>
          streamingRecoveryMessageUUIDs.has(message.uuid),
        )
        for (const message of assistantMessages) {
          if (!streamingRecoveryMessageUUIDs.has(message.uuid)) {
            yield { type: 'tombstone' as const, message }
          }
        }

        assistantMessages.length = 0
        assistantMessages.push(...confirmedMessages)
        toolUseBlocks.length = 0
        for (const message of confirmedMessages) {
          toolUseBlocks.push(
            ...(message.message.content.filter(
              content => content.type === 'tool_use',
            ) as DomainToolUseBlock[]),
          )
        }
        needsFollowUp = true

        if (streamingToolExecutor) {
          streamingToolExecutor.keepOnlyAssistantMessages(
            streamingRecoveryMessageUUIDs,
          )
        }
      }
      queryCheckpoint('query_api_streaming_end')
    } catch (error) {
      logError(error)
      const errorMessage =
        error instanceof Error ? error.message : String(error)

      if (
        error instanceof ImageSizeError ||
        error instanceof ImageResizeError
      ) {
        yield createAssistantAPIErrorMessage({
          content: error.message,
        })
        return { reason: 'image_error' }
      }

      // Generally queryModelWithStreaming should not throw errors but instead
      // yield them as synthetic assistant messages. However if it does throw
      // due to a bug, we may end up in a state where we have already emitted
      // a tool_use block but will stop before emitting the tool_result.
      yield* yieldMissingToolResultBlocks(assistantMessages, errorMessage)

      // Surface the real error instead of a misleading "[Request interrupted
      // by user]" — this path is a model/runtime failure, not a user action.
      // Structured consumers were seeing phantom interrupts on e.g. Node 18's missing
      // Array.prototype.with(), masking the actual cause.
      yield createAssistantAPIErrorMessage({
        content: errorMessage,
      })

      logAntError('Query error', error)
      return { reason: 'model_error', error }
    }

    if (assistantMessages.length > 0 && !streamingRecoveryOccured) {
      void executePostSamplingHooks(
        [...messagesForQuery, ...assistantMessages],
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        querySource,
      )
    }

    // We need to handle a streaming abort before anything else.
    // When using streamingToolExecutor, we must consume getRemainingResults() so the
    // executor can generate synthetic tool_result blocks for queued/in-progress tools.
    // Without this, tool_use blocks would lack matching tool_result blocks.
    if (toolUseContext.abortController.signal.aborted) {
      if (streamingToolExecutor) {
        // Consume remaining results - executor generates synthetic tool_results for
        // aborted tools since it checks the abort signal in executeTool()
        for await (const update of streamingToolExecutor.getRemainingResults()) {
          if (update.message) {
            yield update.message
          }
        }
      } else {
        yield* yieldMissingToolResultBlocks(
          assistantMessages,
          'Interrupted by user',
        )
      }
      // Skip the interruption message for submit-interrupts — the queued
      // user message that follows provides sufficient context.
      if (toolUseContext.abortController.signal.reason !== 'interrupt') {
        yield createUserInterruptionMessage({
          toolUse: false,
        })
      }
      return { reason: 'aborted_streaming' }
    }

    // Yield tool use summary from previous turn — haiku (~1s) resolved during model streaming (5-30s)
    if (pendingToolUseSummary) {
      const summary = await pendingToolUseSummary
      if (summary) {
        yield summary
      }
    }

    if (!needsFollowUp) {
      const lastMessage = assistantMessages.at(-1)

      // Skip stop hooks when the last message is an API error (rate limit,
      // prompt-too-long, auth failure, etc.). The model never produced a
      // real response — hooks evaluating it create a death spiral:
      // error → hook blocking → retry → error → …
      if (lastMessage?.isApiErrorMessage) {
        void executeStopFailureHooks(lastMessage, toolUseContext)
        return { reason: 'completed' }
      }

      // Caller owns the stop-hook pass (see skipStopHooks).
      if (skipStopHooks) {
        return { reason: 'completed' }
      }

      const stopHookResult = yield* handleStopHooks(
        messagesForQuery,
        assistantMessages,
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        querySource,
        stopHookActive,
      )

      if (stopHookResult.preventContinuation) {
        return { reason: 'stop_hook_prevented' }
      }

      if (stopHookResult.blockingErrors.length > 0) {
        const next: State = {
          messages: [
            ...messagesForQuery,
            ...assistantMessages,
            ...stopHookResult.blockingErrors,
          ],
          toolUseContext,
          autoCompactTracking: tracking,
          pendingToolUseSummary: undefined,
          stopHookActive: true,
          turnCount,
          streamRecoveryCount: 0,
          transition: { reason: 'stop_hook_blocking' },
        }
        state = next
        continue
      }

      return { reason: 'completed' }
    }

    let shouldPreventContinuation = false
    let updatedToolUseContext = toolUseContext

    queryCheckpoint('query_tool_execution_start')

    const toolUpdates = streamingToolExecutor
      ? streamingToolExecutor.getRemainingResults()
      : runTools(
          toolUseBlocks as DomainToolUseBlock[],
          assistantMessages,
          canUseTool,
          toolUseContext,
        )

    for await (const update of toolUpdates) {
      if (update.message) {
        yield update.message

        if (
          update.message.type === 'attachment' &&
          update.message.attachment.type === 'hook_stopped_continuation'
        ) {
          shouldPreventContinuation = true
        }

        toolResults.push(
          ...normalizeMessagesForAPI(
            [update.message],
            toolUseContext.options.tools,
          ).filter(_ => _.type === 'user'),
        )
      }
      if (update.newContext) {
        updatedToolUseContext = {
          ...update.newContext,
          queryTracking,
        }
      }
    }
    queryCheckpoint('query_tool_execution_end')

    // Generate tool use summary after tool batch completes — passed to next recursive call
    let nextPendingToolUseSummary:
      | Promise<ToolUseSummaryMessage | null>
      | undefined
    if (
      config.gates.emitToolUseSummaries &&
      toolUseBlocks.length > 0 &&
      !toolUseContext.abortController.signal.aborted &&
      !toolUseContext.agentId // subagents don't surface in mobile UI — skip the Haiku call
    ) {
      const lastAssistantMessage = assistantMessages.at(-1)
      let lastAssistantText: string | undefined
      if (lastAssistantMessage) {
        const textBlocks = lastAssistantMessage.message.content.filter(
          block => block.type === 'text',
        )
        if (textBlocks.length > 0) {
          const lastTextBlock = textBlocks.at(-1)
          if (lastTextBlock && 'text' in lastTextBlock) {
            lastAssistantText = lastTextBlock.text
          }
        }
      }

      const toolUseIds = toolUseBlocks.map(block => block.id)
      const toolInfoForSummary = toolUseBlocks.map(block => {
        const toolResult = toolResults.find(
          result =>
            result.type === 'user' &&
            Array.isArray(result.message.content) &&
            result.message.content.some(
              content =>
                content.type === 'tool_result' &&
                content.tool_use_id === block.id,
            ),
        )
        const resultContent =
          toolResult?.type === 'user' &&
          Array.isArray(toolResult.message.content)
            ? toolResult.message.content.find(
                (c): c is DomainToolResultBlockParam =>
                  c.type === 'tool_result' && c.tool_use_id === block.id,
              )
            : undefined
        return {
          name: block.name,
          input: block.input,
          output:
            resultContent && 'content' in resultContent
              ? resultContent.content
              : null,
        }
      })

      // Fire off summary generation without blocking the next API call
      nextPendingToolUseSummary = generateToolUseSummary({
        tools: toolInfoForSummary,
        signal: toolUseContext.abortController.signal,
        isNonInteractiveSession: toolUseContext.options.isNonInteractiveSession,
        lastAssistantText,
      })
        .then(summary => {
          if (summary) {
            return createToolUseSummaryMessage(summary, toolUseIds)
          }
          return null
        })
        .catch(() => null)
    }

    if (toolUseContext.abortController.signal.aborted) {
      // Skip the interruption message for submit-interrupts — the queued
      // user message that follows provides sufficient context.
      if (toolUseContext.abortController.signal.reason !== 'interrupt') {
        yield createUserInterruptionMessage({
          toolUse: true,
        })
      }
      // Check maxTurns before returning when aborted
      const nextTurnCountOnAbort = turnCount + 1
      if (maxTurns && nextTurnCountOnAbort > maxTurns) {
        yield createAttachmentMessage({
          type: 'max_turns_reached',
          maxTurns,
          turnCount: nextTurnCountOnAbort,
        })
      }
      return { reason: 'aborted_tools' }
    }

    if (shouldPreventContinuation) {
      return { reason: 'hook_stopped' }
    }

    // Explicit completion: the model called FinishRun (subagent pools only).
    // All tools in the round — FinishRun included — have executed; end the
    // loop instead of recursing. Mirrors the max-turns early return below.
    // The attachment is an internal signal consumed by runAgent; it never
    // renders to the API.
    if (toolUseBlocks.some(isFinishRunToolUse)) {
      yield createAttachmentMessage({ type: 'end_turn_requested' })
      return { reason: 'end_turn', turnCount: turnCount + 1 }
    }

    if (tracking?.compacted) {
      tracking.turnCounter++
    }

    // Be careful to do this after tool calls are done, because the API
    // will error if we interleave tool_result messages with regular user messages.

    // Get queued commands snapshot before processing attachments.
    // These will be sent as attachments so Claude can respond to them in the current turn.
    //
    // Drain pending notifications. Task completions default to 'later' and
    // wait for the next turn boundary — there is no mid-turn flush.
    //
    // Slash commands are excluded from mid-turn drain — they must go through
    // processSlashCommand after the turn ends (via useQueueProcessor), not be
    // sent to the model as text. Bash-mode commands are already excluded by
    // INLINE_NOTIFICATION_MODES in getQueuedCommandAttachments.
    //
    // Agent scoping: the queue is a process-global singleton shared by the
    // coordinator and all in-process subagents. Each loop drains only what's
    // addressed to it — main thread drains agentId===undefined, subagents
    // drain their own agentId. User prompts (mode:'prompt') still go to main
    // only; subagents never see the prompt stream.
    const isMainThread =
      querySource.startsWith('repl_main_thread') || querySource === 'sdk'
    const currentAgentId = toolUseContext.agentId
    const matchesThisAgent = (cmd: QueuedCommand) => {
      if (isSlashCommand(cmd)) return false
      if (isMainThread) return cmd.agentId === undefined
      // Subagents drain what is addressed to them — task notifications
      // and prompts queued from their own transcript view (agentId-stamped
      // at enqueue). Main-view prompts never carry an agentId.
      return (
        currentAgentId !== undefined &&
        isAgentAddressedCommand(cmd, currentAgentId)
      )
    }

    // Mechanical cross-turn polling brake: after a single allowed peek, hold
    // consecutive pure-poll turns while owning running background tasks so a
    // model that refuses to end its turn cannot spin through turns/tokens.
    const ownedRunningTasks = getRunningOwnedShellTasks(
      currentAgentId,
      updatedToolUseContext.getAppState,
    )
    const pollKind = classifyPollTurn(
      toolUseBlocks as DomainToolUseBlock[],
      ownedRunningTasks,
    )
    if (pollKind === 'none') {
      consecutivePollTurns = 0
    } else {
      consecutivePollTurns++
    }
    let brakeWokeOnSignal = false
    if (
      pollKind !== 'none' &&
      consecutivePollTurns >= POLL_BRAKE_THRESHOLD &&
      !updatedToolUseContext.abortController.signal.aborted
    ) {
      const hasWakeSignal = () =>
        someCommand(matchesThisAgent) ||
        (currentAgentId !== undefined &&
          getAgentPendingMessageCount(
            currentAgentId,
            updatedToolUseContext.getAppState,
          ) > 0)
      const brakeResult = await waitForPollBrake({
        pollKind,
        consecutivePollTurns,
        ownedTasks: ownedRunningTasks,
        abortSignal: updatedToolUseContext.abortController.signal,
        hasWakeSignal,
        getStillRunningCount: () =>
          getRunningOwnedShellTasks(
            currentAgentId,
            updatedToolUseContext.getAppState,
          ).length,
      })
      if (brakeResult.wake === 'abort') {
        if (
          updatedToolUseContext.abortController.signal.reason !== 'interrupt'
        ) {
          yield createUserInterruptionMessage({ toolUse: false })
        }
        return { reason: 'aborted_tools' }
      }
      if (
        brakeResult.wake === 'signal' ||
        brakeResult.wake === 'tasks-finished'
      ) {
        consecutivePollTurns = 0
        brakeWokeOnSignal = true
      } else {
        const stillOwned = getRunningOwnedShellTasks(
          currentAgentId,
          updatedToolUseContext.getAppState,
        )
        if (stillOwned.length > 0) {
          const brakeAttachment = createAttachmentMessage({
            type: 'poll_brake',
            waitedMs: brakeResult.waitedMs,
            taskIds: stillOwned.map(t => t.id),
            wake: brakeResult.wake,
            isSubagent: currentAgentId !== undefined,
          })
          yield brakeAttachment
          toolResults.push(brakeAttachment)
        }
      }
    }

    // When the polling brake woke on a signal, widen the drain to 'later' so
    // monitor notices (queued at 'later') drain alongside shell completions.
    const queuedCommandsSnapshot = getCommandsByMaxPriority(
      brakeWokeOnSignal ? 'later' : 'next',
    ).filter(matchesThisAgent)

    for await (const attachment of getAttachmentMessages(
      null,
      updatedToolUseContext,
      null,
      queuedCommandsSnapshot,
      [...messagesForQuery, ...assistantMessages, ...toolResults],
      querySource,
    )) {
      yield attachment
      toolResults.push(attachment)
    }

    // Memory prefetch consume: only if settled and not already consumed on
    // an earlier iteration. If not settled yet, skip (zero-wait) and retry
    // next iteration — the prefetch gets as many chances as there are loop
    // iterations before the turn ends. readFileState (cumulative across
    // iterations) filters out memories the model already Read/Wrote/Edited
    // — including in earlier iterations, which the per-iteration
    // toolUseBlocks array would miss.
    if (
      pendingMemoryPrefetch &&
      pendingMemoryPrefetch.settledAt !== null &&
      pendingMemoryPrefetch.consumedOnIteration === -1
    ) {
      const memoryAttachments = filterDuplicateMemoryAttachments(
        await pendingMemoryPrefetch.promise,
        toolUseContext.readFileState,
      )
      for (const memAttachment of memoryAttachments) {
        const msg = createAttachmentMessage(memAttachment)
        yield msg
        toolResults.push(msg)
      }
      pendingMemoryPrefetch.consumedOnIteration = turnCount - 1
    }

    // Remove only commands that were actually consumed as attachments.
    // Prompt and task-notification commands are converted to attachments above.
    const consumedCommands = queuedCommandsSnapshot.filter(
      cmd => cmd.mode === 'prompt' || cmd.mode === 'task-notification',
    )
    if (consumedCommands.length > 0) {
      for (const cmd of consumedCommands) {
        if (cmd.uuid) {
          consumedCommandUuids.push(cmd.uuid)
          notifyCommandLifecycle(cmd.uuid, 'started')
        }
      }
      removeFromQueue(consumedCommands)
    }

    const fileChangeAttachmentCount = count(
      toolResults,
      tr =>
        tr.type === 'attachment' && tr.attachment.type === 'edited_text_file',
    )

    // Refresh tools between turns so newly-connected MCP servers become available
    if (updatedToolUseContext.options.refreshTools) {
      const refreshedTools = updatedToolUseContext.options.refreshTools()
      if (refreshedTools !== updatedToolUseContext.options.tools) {
        updatedToolUseContext = {
          ...updatedToolUseContext,
          options: {
            ...updatedToolUseContext.options,
            tools: refreshedTools,
          },
        }
      }
    }

    const toolUseContextWithQueryTracking = {
      ...updatedToolUseContext,
      queryTracking,
    }

    // Each time we have tool results and are about to recurse, that's a turn
    const nextTurnCount = streamingRecoveryOccured ? turnCount : turnCount + 1

    if (maxTurns && !streamingRecoveryOccured && nextTurnCount > maxTurns) {
      yield createAttachmentMessage({
        type: 'max_turns_reached',
        maxTurns,
        turnCount: nextTurnCount,
      })
      return { reason: 'max_turns', turnCount: nextTurnCount }
    }

    queryCheckpoint('query_recursive_call')
    const next: State = {
      messages: [...messagesForQuery, ...assistantMessages, ...toolResults],
      toolUseContext: toolUseContextWithQueryTracking,
      autoCompactTracking: tracking,
      turnCount: nextTurnCount,
      streamRecoveryCount: streamingRecoveryOccured
        ? streamRecoveryCount + 1
        : 0,
      pendingToolUseSummary: nextPendingToolUseSummary,
      stopHookActive,
      transition: {
        reason: streamingRecoveryOccured ? 'stream_recovery' : 'next_turn',
      },
    }
    state = next
  } // while (true)
}
