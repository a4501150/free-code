import { getOriginalCwd, getLastInteractionTime } from '../bootstrap/state.js'
import { getSystemContext, getUserContext } from '../context.js'
import { getSystemPrompt } from '../constants/prompts.js'
import { setClipboard } from '../ink/termio/osc.js'
import { sendNotification } from '../services/notifier.js'
import { diagnosticTracker } from '../services/diagnosticTracking.js'
import { partialCompactConversation } from '../services/compact/compact.js'
import type { AppState } from '../state/AppStateStore.js'
import type { ToolUseContext } from '../Tool.js'
import type { DomainUserImageBlock } from '../types/domain.js'
import type {
  Message as MessageType,
  PartialCompactDirection,
  UserMessage,
} from '../types/message.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import type { PastedContent } from '../utils/config.js'
import { logForDebugging } from '../utils/debug.js'
import {
  createFileStateCacheWithSizeLimit,
  mergeFileStateCaches,
  READ_FILE_STATE_CACHE_SIZE,
} from '../utils/fileStateCache.js'
import {
  type FileHistoryState,
  fileHistoryHasAnyChanges,
} from '../utils/fileHistory.js'
import { messagesAfterAreOnlySynthetic } from '../utils/messagePredicates.js'
import {
  extractBashToolsFromMessages,
  extractReadFilesFromMessages,
} from '../utils/queryHelpers.js'
import { getInitialSettings } from '../utils/settings/settings.js'
import { buildEffectiveSystemPrompt } from '../utils/systemPrompt.js'

type ReadFileStateCache = ReturnType<typeof createFileStateCacheWithSizeLimit>

export function restoreReadFileStateFromMessages({
  messages,
  cwd = getOriginalCwd(),
  readFileState,
  bashTools,
}: {
  messages: MessageType[]
  cwd?: string
  readFileState: { current: ReadFileStateCache }
  bashTools: { current: Set<string> }
}): void {
  const extracted = extractReadFilesFromMessages(
    messages,
    cwd,
    READ_FILE_STATE_CACHE_SIZE,
  )
  readFileState.current = mergeFileStateCaches(readFileState.current, extracted)
  for (const tool of extractBashToolsFromMessages(messages)) {
    bashTools.current.add(tool)
  }
}

export async function initializeReplMemoryFiles(readFileState: {
  current: ReadFileStateCache
}): Promise<void> {
  const memoryFiles = await getMemoryFiles()
  if (memoryFiles.length > 0) {
    const fileList = memoryFiles
      .map(
        f =>
          `  [${f.type}] ${f.path} (${f.content.length} chars)${f.parent ? ` (included by ${f.parent})` : ''}`,
      )
      .join('\n')
    logForDebugging(
      `Loaded ${memoryFiles.length} CLAUDE.md/rules files:\n${fileList}`,
    )
  } else {
    logForDebugging('No CLAUDE.md/rules files found')
  }
  for (const file of memoryFiles) {
    // When the injected content doesn't match disk (stripped HTML comments,
    // stripped frontmatter, MEMORY.md truncation), cache the RAW disk bytes
    // with isPartialView so Edit/Write require a real Read first while
    // getChangedFiles + nested_memory dedup still work.
    readFileState.current.set(file.path, {
      content: file.contentDiffersFromDisk
        ? (file.rawContent ?? file.content)
        : file.content,
      timestamp: Date.now(),
      offset: undefined,
      limit: undefined,
      isPartialView: file.contentDiffersFromDisk,
    })
  }
}

export async function copyTextToClipboardAndEmit(text: string): Promise<void> {
  // setClipboard RETURNS OSC 52 — caller must stdout.write (tmux side-effects load-buffer, but that's tmux-only).
  const raw = await setClipboard(text)
  if (raw) process.stdout.write(raw)
}

export async function shouldConfirmRewind({
  messages,
  raw,
  rawIdx,
  fileHistory,
}: {
  messages: MessageType[]
  raw: UserMessage
  rawIdx: number
  fileHistory: FileHistoryState
}): Promise<boolean> {
  // Same skip-confirm check as /rewind: lossless → direct, else confirm dialog.
  const noFileChanges = !(await fileHistoryHasAnyChanges(fileHistory, raw.uuid))
  const onlySynthetic = messagesAfterAreOnlySynthetic(messages, rawIdx)
  return !(noFileChanges && onlySynthetic)
}

export function findRawMessageIndex(
  messages: MessageType[],
  uuid: string,
): number {
  const prefix = uuid.slice(0, 24)
  return messages.findIndex(m => m.uuid.slice(0, 24) === prefix)
}

export function applyRewindMessageToAppState(
  prev: AppState,
  message: UserMessage,
): AppState {
  return {
    ...prev,
    toolPermissionContext:
      message.permissionMode &&
      prev.toolPermissionContext.mode !== message.permissionMode
        ? {
            ...prev.toolPermissionContext,
            mode: message.permissionMode,
          }
        : prev.toolPermissionContext,
    promptSuggestion: {
      text: null,
      promptId: null,
      shownAt: 0,
      acceptedAt: 0,
      generationRequestId: null,
    },
  }
}

export function extractPastedContentsFromMessage(
  message: UserMessage,
): Record<number, PastedContent> | null {
  if (
    !Array.isArray(message.message.content) ||
    !message.message.content.some(block => block.type === 'image')
  ) {
    return null
  }
  const imageBlocks: Array<DomainUserImageBlock> =
    message.message.content.filter(
      (block): block is DomainUserImageBlock => block.type === 'image',
    )
  const newPastedContents: Record<number, PastedContent> = {}
  imageBlocks.forEach((block, index) => {
    if (block.source.type === 'base64') {
      const id = message.imagePasteIds?.[index] ?? index + 1
      newPastedContents[id] = {
        id,
        type: 'image',
        content: block.source.data,
        mediaType: block.source.media_type,
      }
    }
  })
  return newPastedContents
}

export function getIdlePromptNotificationThresholdMs(): number {
  return getInitialSettings().messageIdleNotifThresholdMs ?? 60000
}

export function notifyIdlePromptIfNeeded({
  lastQueryCompletionTime,
  isLoading,
  toolJSX,
  focusedInputDialogRef,
  terminal,
}: {
  lastQueryCompletionTime: number
  isLoading: boolean
  toolJSX: unknown
  focusedInputDialogRef: { current: unknown }
  terminal: Parameters<typeof sendNotification>[1]
}): void {
  const lastUserInteraction = getLastInteractionTime()
  if (lastUserInteraction > lastQueryCompletionTime) {
    return
  }
  const idleTimeSinceResponse = Date.now() - lastQueryCompletionTime
  if (
    !isLoading &&
    !toolJSX &&
    focusedInputDialogRef.current === undefined &&
    idleTimeSinceResponse >= getIdlePromptNotificationThresholdMs()
  ) {
    void sendNotification(
      {
        message: 'Claude is waiting for your input',
        notificationType: 'idle_prompt',
      },
      terminal,
    )
  }
}

export async function summarizeMessagesWithContext({
  compactMessages,
  messageIndex,
  context,
  feedback,
  direction,
}: {
  compactMessages: MessageType[]
  messageIndex: number
  context: ToolUseContext
  feedback?: string
  direction: PartialCompactDirection
}) {
  const appState = context.getAppState()
  const defaultSysPrompt = await getSystemPrompt(
    context.options.tools,
    Array.from(
      appState.toolPermissionContext.additionalWorkingDirectories.keys(),
    ),
  )
  const systemPrompt = buildEffectiveSystemPrompt({
    mainThreadAgentDefinition: undefined,
    toolUseContext: context,
    customSystemPrompt: context.options.customSystemPrompt,
    defaultSystemPrompt: defaultSysPrompt,
    appendSystemPrompt: context.options.appendSystemPrompt,
  })
  const [userContext, systemContext] = await Promise.all([
    getUserContext(),
    getSystemContext(),
  ])

  return partialCompactConversation(
    compactMessages,
    messageIndex,
    context,
    {
      systemPrompt,
      userContext,
      systemContext,
      toolUseContext: context,
      forkContextMessages: compactMessages,
    },
    feedback,
    direction,
  )
}

export function isTerminalTitleDisabled(): boolean {
  return getInitialSettings().terminalTitleEnabled === false
}

export function isMessageActionsDisabled(): boolean {
  return !(getInitialSettings().messageActionsEnabled ?? true)
}

export function shutdownDiagnostics(): void {
  void diagnosticTracker.shutdown()
}
