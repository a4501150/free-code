import { randomUUID, type UUID } from 'crypto'
import type { Dirent } from 'fs'
import { copyFile, mkdir, readdir } from 'fs/promises'
import { join } from 'path'
import {
  getPlanSlugCache,
  getSessionId,
  markPostCompaction,
  regenerateSessionId,
} from '../../bootstrap/state.js'
import {
  getEnvContext,
  getSystemContext,
  getUserContext,
} from '../../context.js'
import type { QuerySource } from '../../constants/querySource.js'
import { asAgentId, type SessionId } from '../../types/ids.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  SystemSessionHandoverMessage,
} from '../../types/message.js'
import type { ToolUseContext } from '../../Tool.js'
import { isLocalAgentTask } from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import {
  createAttachmentMessage,
  getPostCompactSkillListingAttachment,
  type SessionHandoverAttachment,
  type SessionHandoverReference,
} from '../../utils/attachments.js'
import { createUserContextSnapshotAttachments } from '../../utils/contextSnapshots.js'
import { logForDebugging } from '../../utils/debug.js'
import { cacheToObject } from '../../utils/fileStateCache.js'
import {
  copyFileHistoryBackupsForHandover,
  fileHistoryEnabled,
  fileHistoryMakeSnapshot,
} from '../../utils/fileHistory.js'
import type { CacheSafeParams } from '../../utils/forkedAgent.js'
import {
  executePostCompactHooks,
  executePreCompactHooks,
} from '../../utils/hooks.js'
import {
  createUserMessage,
  formatSessionHandoverTitle,
  getAssistantMessageText,
} from '../../utils/messages.js'
import {
  ensureScratchpadDir,
  getScratchpadDir,
  isScratchpadEnabled,
} from '../../utils/permissions/filesystem.js'
import { setPlanSlug } from '../../utils/plans.js'
import {
  clearSessionMetadata,
  conversationTargetFromContext,
  getAgentTranscriptPath,
  getSessionAiTitle,
  getTranscriptPath,
  resetSessionFilePointer,
  restoreSessionMetadata,
  saveAiGeneratedTitle,
  snapshotSessionMetadata,
} from '../../utils/sessionStorage.js'
import { processSessionStartHooks } from '../../utils/sessionStart.js'
import { initTaskOutputAsSymlink } from '../../utils/task/diskOutput.js'
import { getTasksDir } from '../../utils/tasks.js'
import { tokenCountWithEstimation } from '../../utils/tokens.js'
import {
  PROMPT_TOO_LONG_ERROR_MESSAGE,
  startsWithApiErrorPrefix,
} from '../api/errors.js'
import { notifyCompaction } from '../api/promptCacheBreakDetection.js'
import { writeSessionTranscriptSegment } from '../sessionTranscript/sessionTranscript.js'
import {
  addErrorNotificationIfNeeded,
  createBackgroundTaskAttachmentsIfNeeded,
  createPlanAttachmentIfNeeded,
  createPlanModeAttachmentIfNeeded,
  createPostCompactFileAttachments,
  createSkillAttachmentIfNeeded,
  ERROR_MESSAGE_NOT_ENOUGH_MESSAGES,
  ERROR_MESSAGE_PROMPT_TOO_LONG,
  MAX_PTL_RETRIES,
  mergeHookInstructions,
  POST_COMPACT_MAX_FILES_TO_RESTORE,
  pushReAnnounceAttachments,
  type RecompactionInfo,
  streamCompactSummary,
  truncateHeadForPTLRetry,
} from './compact.js'
import {
  formatCompactSummary,
  getCompactPrompt,
  getCompactUserSummaryMessage,
} from './prompt.js'
import { runPostCompactCleanup } from './postCompactCleanup.js'

export type PerformSessionHandoverOptions = {
  messages: Message[]
  context: ToolUseContext
  cacheSafeParams: CacheSafeParams
  trigger: 'auto' | 'manual'
  suppressFollowUpQuestions: boolean
  customInstructions?: string
  recompactionInfo?: RecompactionInfo
}

export type HandoverResult = {
  event: SystemSessionHandoverMessage
  seed: Message[]
}

function fileReference(
  message: AttachmentMessage,
): SessionHandoverReference | null {
  const att = message.attachment
  if (
    att.type !== 'file' &&
    att.type !== 'already_read_file' &&
    att.type !== 'compact_file_reference' &&
    att.type !== 'pdf_reference'
  ) {
    return null
  }
  return {
    kind: 'file',
    label: att.displayPath ?? att.filename,
    path: att.filename,
  }
}

function taskReference(
  message: AttachmentMessage,
): SessionHandoverReference | null {
  if (message.attachment.type !== 'task_status') return null
  const att = message.attachment
  return {
    kind: 'task',
    label: att.description || att.taskId,
    ...(att.outputFilePath ? { path: att.outputFilePath } : {}),
  }
}

function planReference(
  message: AttachmentMessage,
): SessionHandoverReference | null {
  const att = message.attachment
  if (att.type === 'plan_file_reference') {
    return { kind: 'plan', label: att.planFilePath, path: att.planFilePath }
  }
  if (att.type === 'plan_mode') {
    return { kind: 'plan', label: 'plan mode', path: att.planFilePath }
  }
  return null
}

function skillReferences(
  message: AttachmentMessage,
): SessionHandoverReference[] {
  const att = message.attachment
  if (att.type === 'invoked_skills') {
    return att.skills.map(skill => ({
      kind: 'skill' as const,
      label: skill.name,
      path: skill.path,
    }))
  }
  if (att.type === 'skill_listing') {
    return [
      {
        kind: 'skill',
        label: `${att.skillCount} skill${att.skillCount === 1 ? '' : 's'} available`,
      },
    ]
  }
  return []
}

function reannounceReference(
  message: AttachmentMessage,
): SessionHandoverReference {
  return { kind: 'reannounce', label: message.attachment.type }
}

function contextReferences(
  messages: AttachmentMessage[],
): SessionHandoverReference[] {
  return messages.map(message => {
    const att = message.attachment
    if (att.type === 'user_context_snapshot') {
      return {
        kind: 'context',
        label: att.domain
          ? `session context (${att.domain})`
          : 'session context',
      }
    }
    return { kind: 'context', label: att.type }
  })
}

function hookReferences(messages: Message[]): SessionHandoverReference[] {
  const refs: SessionHandoverReference[] = []
  for (const message of messages) {
    if (message.type === 'attachment') {
      refs.push({ kind: 'hook', label: message.attachment.type })
    } else if (message.type === 'system') {
      refs.push({ kind: 'hook', label: message.subtype ?? 'system' })
    } else if (message.type === 'user' || message.type === 'assistant') {
      refs.push({ kind: 'hook', label: message.type })
    }
  }
  return refs
}

async function copyDirectoryContents(
  sourceDir: string,
  targetDir: string,
): Promise<void> {
  let entries: Dirent[]
  try {
    entries = await readdir(sourceDir, { withFileTypes: true })
  } catch {
    return
  }
  await mkdir(targetDir, { recursive: true })
  await Promise.all(
    entries.map(async entry => {
      const sourcePath = join(sourceDir, entry.name)
      const targetPath = join(targetDir, entry.name)
      try {
        if (entry.isDirectory()) {
          await copyDirectoryContents(sourcePath, targetPath)
        } else if (entry.isFile()) {
          await copyFile(sourcePath, targetPath)
        }
      } catch (err) {
        logForDebugging(
          `Handover scratchpad copy failed for ${sourcePath}: ${err}`,
          {
            level: 'warn',
          },
        )
      }
    }),
  )
}

async function copyTaskListFiles(
  fromSessionId: string,
  toSessionId: string,
): Promise<void> {
  if (fromSessionId === toSessionId) return
  const sourceDir = getTasksDir(fromSessionId)
  const targetDir = getTasksDir(toSessionId)
  let entries: Dirent[]
  try {
    entries = await readdir(sourceDir, { withFileTypes: true })
  } catch {
    return
  }
  await mkdir(targetDir, { recursive: true })
  await Promise.all(
    entries.map(async entry => {
      if (entry.name === '.lock' || !entry.isFile()) return
      const sourcePath = join(sourceDir, entry.name)
      try {
        await copyFile(sourcePath, join(targetDir, entry.name))
      } catch (err) {
        logForDebugging(
          `Handover task-list copy failed for ${sourcePath}: ${err}`,
          {
            level: 'warn',
          },
        )
      }
    }),
  )
}

/**
 * Session A -> session B compaction handover.
 *
 * Generates the summary using A's main-loop model/context, switches the main
 * session to a fresh B with full continuity (main threads only), and returns
 * the seed B starts from plus the `session_handover` event consumers use to
 * replace active messages. A's transcript is never modified.
 */
export async function performSessionHandover({
  messages,
  context,
  cacheSafeParams,
  trigger,
  suppressFollowUpQuestions,
  customInstructions,
  recompactionInfo,
}: PerformSessionHandoverOptions): Promise<HandoverResult> {
  const isAuto = trigger === 'auto'
  // Only a main-session conversation owns the live session id; subagent,
  // forked-agent, and background-main-session queries all write sidechain
  // transcripts and must keep the active session unchanged.
  const isSidechain = conversationTargetFromContext(context).kind === 'agent'
  try {
    if (messages.length === 0) {
      throw new Error(ERROR_MESSAGE_NOT_ENOUGH_MESSAGES)
    }

    const preCompactTokenCount = tokenCountWithEstimation(messages)
    const oldSessionId = getSessionId()
    const oldTranscriptPath = getTranscriptPath()
    const aiTitlePromise = isSidechain
      ? Promise.resolve(undefined)
      : getSessionAiTitle(oldSessionId)
    const querySource: QuerySource =
      recompactionInfo?.querySource ?? context.options.querySource ?? 'compact'

    context.onCompactProgress?.({
      type: 'hooks_start',
      hookType: 'pre_compact',
    })
    context.setSDKStatus?.('compacting')
    const preHookResult = await executePreCompactHooks(
      {
        trigger,
        customInstructions: customInstructions ?? null,
      },
      context.abortController.signal,
    )
    const mergedCustomInstructions = mergeHookInstructions(
      customInstructions,
      preHookResult.newCustomInstructions,
    )
    const preDisplayMessage = preHookResult.userDisplayMessage

    context.setStreamMode?.('requesting')
    context.setResponseLength?.(() => 0)
    context.onCompactProgress?.({ type: 'compact_start' })

    const compactPrompt = getCompactPrompt(mergedCustomInstructions)
    const summaryRequest = createUserMessage({ content: compactPrompt })

    let messagesToSummarize = messages
    let retryCacheSafeParams = cacheSafeParams
    let summaryResponse: AssistantMessage
    let rawSummary: string | null
    let ptlAttempts = 0
    for (;;) {
      summaryResponse = await streamCompactSummary({
        messages: messagesToSummarize,
        summaryRequest,
        context,
        cacheSafeParams: retryCacheSafeParams,
      })
      rawSummary = getAssistantMessageText(summaryResponse)
      if (!rawSummary?.startsWith(PROMPT_TOO_LONG_ERROR_MESSAGE)) break

      ptlAttempts++
      const truncated =
        ptlAttempts <= MAX_PTL_RETRIES
          ? truncateHeadForPTLRetry(messagesToSummarize, summaryResponse)
          : null
      if (!truncated) {
        throw new Error(ERROR_MESSAGE_PROMPT_TOO_LONG)
      }
      messagesToSummarize = truncated
      retryCacheSafeParams = {
        ...retryCacheSafeParams,
        forkContextMessages: truncated,
      }
    }

    if (!rawSummary) {
      logForDebugging(
        `Handover failed: no summary text in response. Response: ${JSON.stringify(summaryResponse)}`,
        { level: 'error' },
      )
      throw new Error(
        `Failed to generate conversation summary - response did not contain valid text content`,
      )
    }
    if (startsWithApiErrorPrefix(rawSummary)) {
      throw new Error(rawSummary)
    }
    if (!formatCompactSummary(rawSummary)) {
      logForDebugging(
        `Handover failed: summary was empty after formatting. Response: ${JSON.stringify(summaryResponse)}`,
        { level: 'error' },
      )
      throw new Error(
        `Failed to generate conversation summary - response did not contain valid text content`,
      )
    }

    const summary = getCompactUserSummaryMessage(
      rawSummary,
      suppressFollowUpQuestions,
      oldTranscriptPath,
    )

    // Building A-derived items before the switch so files/plans/skills resolve
    // against A's read state and session.
    const preCompactReadFileState = cacheToObject(context.readFileState)
    context.readFileState.clear()
    context.loadedNestedMemoryPaths?.clear()

    const planAttachment = createPlanAttachmentIfNeeded(context.agentId)
    const skillAttachment = createSkillAttachmentIfNeeded(context.agentId)
    const reannounceAttachments: AttachmentMessage[] = []
    const [
      fileAttachments,
      asyncAgentAttachments,
      planModeAttachment,
      skillListingAttachment,
    ] = await Promise.all([
      createPostCompactFileAttachments(
        preCompactReadFileState,
        context,
        POST_COMPACT_MAX_FILES_TO_RESTORE,
      ),
      createBackgroundTaskAttachmentsIfNeeded(context),
      createPlanModeAttachmentIfNeeded(context),
      getPostCompactSkillListingAttachment(context),
      pushReAnnounceAttachments(reannounceAttachments, context, []),
    ])
    const skillListingMessage = skillListingAttachment
      ? createAttachmentMessage(skillListingAttachment)
      : null

    const itemMessages: AttachmentMessage[] = [
      ...fileAttachments,
      ...asyncAgentAttachments,
      ...(planAttachment ? [planAttachment] : []),
      ...(planModeAttachment ? [planModeAttachment] : []),
      ...(skillAttachment ? [skillAttachment] : []),
      ...(skillListingMessage ? [skillListingMessage] : []),
      ...reannounceAttachments,
    ]

    const references: SessionHandoverReference[] = []
    for (const message of fileAttachments) {
      const ref = fileReference(message)
      if (ref) references.push(ref)
    }
    for (const message of asyncAgentAttachments) {
      const ref = taskReference(message)
      if (ref) references.push(ref)
    }
    if (planAttachment) {
      const ref = planReference(planAttachment)
      if (ref) references.push(ref)
    }
    if (planModeAttachment) {
      const ref = planReference(planModeAttachment)
      if (ref) references.push(ref)
    }
    if (skillAttachment) references.push(...skillReferences(skillAttachment))
    if (skillListingMessage) {
      references.push(...skillReferences(skillListingMessage))
    }
    for (const message of reannounceAttachments) {
      references.push(reannounceReference(message))
    }

    context.onCompactProgress?.({
      type: 'hooks_start',
      hookType: 'post_compact',
    })
    const postHookResult = await executePostCompactHooks(
      {
        trigger,
        compactSummary: rawSummary,
      },
      context.abortController.signal,
    )
    const combinedUserDisplayMessage = [
      preDisplayMessage,
      postHookResult.userDisplayMessage,
    ]
      .filter(Boolean)
      .join('\n')

    const handoverAttachment: SessionHandoverAttachment = {
      type: 'session_handover',
      fromSessionId: oldSessionId as unknown as UUID,
      trigger,
      preTokens: preCompactTokenCount,
      summary,
      references,
      ...(combinedUserDisplayMessage
        ? { userDisplayMessage: combinedUserDisplayMessage }
        : {}),
    }
    const handoverMessage = createAttachmentMessage(handoverAttachment)

    // A-specific transcript segment write must happen before switching.
    void writeSessionTranscriptSegment(messages)

    let toSessionId: SessionId = oldSessionId
    if (!isSidechain) {
      const metadataSnapshot = snapshotSessionMetadata()
      const planSlug = getPlanSlugCache().get(oldSessionId)
      const aiTitle = await aiTitlePromise
      const oldScratchpadDir = getScratchpadDir()
      const appStateBeforeSwitch = context.getAppState()
      const fileHistorySnapshots =
        appStateBeforeSwitch.fileHistory?.snapshots ?? []

      regenerateSessionId({ setCurrentAsParent: true })
      toSessionId = getSessionId()
      await resetSessionFilePointer()

      clearSessionMetadata()
      restoreSessionMetadata(metadataSnapshot)
      if (planSlug) setPlanSlug(toSessionId, planSlug)
      if (aiTitle) saveAiGeneratedTitle(toSessionId as unknown as UUID, aiTitle)

      const copyResults = await Promise.allSettled([
        (async () => {
          if (!isScratchpadEnabled()) return
          await ensureScratchpadDir()
          await copyDirectoryContents(oldScratchpadDir, getScratchpadDir())
        })(),
        (async () => {
          if (!fileHistoryEnabled()) return
          await copyFileHistoryBackupsForHandover(
            String(oldSessionId),
            fileHistorySnapshots,
          )
          await fileHistoryMakeSnapshot(updater => {
            context.setAppState(prev => ({
              ...prev,
              fileHistory: updater(prev.fileHistory),
            }))
          }, handoverMessage.uuid)
        })(),
        copyTaskListFiles(String(oldSessionId), String(toSessionId)),
      ])
      for (const result of copyResults) {
        if (result.status === 'rejected') {
          logForDebugging(
            `Handover continuity copy failed in session ${toSessionId}: ${result.reason}`,
            { level: 'warn' },
          )
        }
      }

      for (const task of Object.values(appStateBeforeSwitch.tasks)) {
        if (isLocalAgentTask(task) && task.status === 'running') {
          void initTaskOutputAsSymlink(
            task.id,
            getAgentTranscriptPath(asAgentId(task.agentId)),
          )
        }
      }
    }

    runPostCompactCleanup(querySource)
    notifyCompaction(querySource, context.agentId)
    markPostCompaction()

    // B's scratchpad path changed with the session id; drop the memoized
    // system context so the snapshot reflects B.
    if (!isSidechain) {
      getSystemContext.cache.clear?.()
    }

    context.onCompactProgress?.({
      type: 'hooks_start',
      hookType: 'session_start',
    })
    const appStateForContext = context.getAppState()
    const [userContext, systemContext, envValue, hookMessages] =
      await Promise.all([
        getUserContext(),
        getSystemContext(),
        getEnvContext(
          context.options.mainLoopModel,
          Array.from(
            appStateForContext.toolPermissionContext.additionalWorkingDirectories.keys(),
          ),
        ),
        processSessionStartHooks('compact', {
          model: context.options.mainLoopModel,
        }),
      ])
    const snapshotMessages = createUserContextSnapshotAttachments({
      userContext,
      systemContext,
      env: envValue,
    })

    references.push(...contextReferences(snapshotMessages))
    references.push(...hookReferences(hookMessages))

    const seed: Message[] = [
      handoverMessage,
      ...itemMessages,
      ...snapshotMessages,
      ...hookMessages,
    ]

    const event: SystemSessionHandoverMessage = {
      type: 'system',
      subtype: 'session_handover',
      uuid: randomUUID() as UUID,
      timestamp: new Date().toISOString(),
      content: formatSessionHandoverTitle(oldSessionId),
      level: 'info',
      isMeta: false,
      sessionId: String(toSessionId),
      fromSessionId: String(oldSessionId),
      trigger,
      seed,
      ...(combinedUserDisplayMessage
        ? { userDisplayMessage: combinedUserDisplayMessage }
        : {}),
    }

    return { event, seed }
  } catch (error) {
    if (!isAuto) {
      addErrorNotificationIfNeeded(error, context)
    }
    throw error
  } finally {
    context.setStreamMode?.('requesting')
    context.setResponseLength?.(() => 0)
    context.onCompactProgress?.({ type: 'compact_end' })
    context.setSDKStatus?.(null)
  }
}
