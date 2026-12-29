import type { UUID } from 'crypto'
import type { Tools } from '../Tool.js'
import { findToolByName } from '../Tool.js'
import { BRIEF_TOOL_NAME } from '../tools/BriefTool/prompt.js'
import { SEND_USER_FILE_TOOL_NAME } from '../tools/SendUserFileTool/prompt.js'
import type {
  Message as MessageType,
  NormalizedMessage,
  ProgressMessage as ProgressMessageType,
  RenderableMessage,
} from '../types/message.js'
import { collapseBackgroundBashNotifications } from '../utils/collapseBackgroundBashNotifications.js'
import { collapseHookSummaries } from '../utils/collapseHookSummaries.js'
import { collapseReadSearchGroups } from '../utils/collapseReadSearch.js'
import { applyGrouping } from '../utils/groupToolUses.js'
import {
  attachmentHasSystemReminder,
  buildMessageLookups,
  createAssistantMessage,
  deriveUUID,
  getToolUseID,
  getToolUseIDs,
  hasUnresolvedHooksFromLookup,
  isInjectedContextText,
  isNotEmptyMessage,
  normalizeMessages,
  reorderMessagesInUI,
  shouldShowUserMessage,
  type StreamingToolUse,
} from '../utils/messages.js'
import { getInitialSettings } from '../utils/settings/settings.js'
import { renderableSearchText } from '../utils/transcriptSearch.js'
import { every } from 'src/utils/set.js'
import type { Screen } from '../types/repl.js'
import type { RenderableMessage as RenderableMessageType } from '../types/message.js'
import { shouldHideAttachmentInUI } from './messages/attachmentVisibility.js'

export const MAX_MESSAGES_TO_SHOW_IN_TRANSCRIPT_MODE = 30
export const MAX_MESSAGES_WITHOUT_VIRTUALIZATION = 200
export const MESSAGE_CAP_STEP = 50

export type SliceAnchor = { uuid: string; idx: number } | null

/**
 * In brief-only mode, filter messages to show ONLY Brief tool_use blocks,
 * their tool_results, and real user input. All assistant text is dropped —
 * if the model forgets to call Brief, the user sees nothing for that turn.
 * That's on the model to get right; the filter does not second-guess it.
 */
export function filterForBriefTool<
  T extends {
    type: string
    subtype?: string
    isMeta?: boolean
    isApiErrorMessage?: boolean
    message?: {
      content: Array<{
        type: string
        name?: string
        tool_use_id?: string
      }>
    }
    attachment?: {
      type: string
      isMeta?: boolean
      origin?: unknown
      commandMode?: string
    }
  },
>(messages: T[], briefToolNames: string[]): T[] {
  const nameSet = new Set(briefToolNames)
  // tool_use always precedes its tool_result in the array, so we can collect
  // IDs and match against them in a single pass.
  const briefToolUseIDs = new Set<string>()
  return messages.filter(msg => {
    // System messages (attach confirmation, remote errors, compact boundaries)
    // must stay visible — dropping them leaves the viewer with no feedback.
    // Exception: api_metrics is per-turn debug noise (TTFT, config writes,
    // hook timing) that defeats the point of brief mode. Still visible in
    // transcript mode (ctrl+o) which bypasses this filter.
    if (msg.type === 'system') return msg.subtype !== 'api_metrics'
    const block = msg.message?.content[0]
    if (msg.type === 'assistant') {
      // API error messages (auth failures, rate limits, etc.) must stay visible
      if (msg.isApiErrorMessage) return true
      // Keep Brief tool_use blocks (renders with standard tool call chrome,
      // and must be in the list so buildMessageLookups can resolve tool results)
      if (block?.type === 'tool_use' && block.name && nameSet.has(block.name)) {
        if ('id' in block) {
          briefToolUseIDs.add((block as { id: string }).id)
        }
        return true
      }
      return false
    }
    if (msg.type === 'user') {
      if (block?.type === 'tool_result') {
        return (
          block.tool_use_id !== undefined &&
          briefToolUseIDs.has(block.tool_use_id)
        )
      }
      // Real user input only — drop meta/tick messages.
      return !msg.isMeta
    }
    if (msg.type === 'attachment') {
      // Human input drained mid-turn arrives as a queued_command attachment
      // (query.ts mid-chain drain → getQueuedCommandAttachments). Keep it —
      // it's what the user typed. commandMode === 'prompt' positively
      // identifies human-typed input; task-notification callers set
      // mode: 'task-notification' but not origin/isMeta, so the positive
      // commandMode check is required to exclude them.
      const att = msg.attachment
      return (
        att?.type === 'queued_command' &&
        att.commandMode === 'prompt' &&
        !att.isMeta &&
        att.origin === undefined
      )
    }
    return false
  })
}

/**
 * Full-transcript counterpart to filterForBriefTool. When the Brief tool is
 * in use, the model's text output is redundant with the SendUserMessage
 * content it wrote right after — drop the text so only the SendUserMessage
 * block shows. Tool calls and their results stay visible.
 *
 * Per-turn: only drops text in turns that actually called Brief. If the
 * model forgets, text still shows — otherwise the user would see nothing.
 */
export function dropTextInBriefTurns<
  T extends {
    type: string
    isMeta?: boolean
    message?: { content: Array<{ type: string; name?: string }> }
  },
>(messages: T[], briefToolNames: string[]): T[] {
  const nameSet = new Set(briefToolNames)
  // First pass: find which turns (bounded by non-meta user messages) contain
  // a Brief tool_use. Tag each assistant text block with its turn index.
  const turnsWithBrief = new Set<number>()
  const textIndexToTurn: number[] = []
  let turn = 0
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!
    const block = msg.message?.content[0]
    if (msg.type === 'user' && block?.type !== 'tool_result' && !msg.isMeta) {
      turn++
      continue
    }
    if (msg.type === 'assistant') {
      if (block?.type === 'text') {
        textIndexToTurn[i] = turn
      } else if (
        block?.type === 'tool_use' &&
        block.name &&
        nameSet.has(block.name)
      ) {
        turnsWithBrief.add(turn)
      }
    }
  }
  if (turnsWithBrief.size === 0) return messages
  // Second pass: drop text blocks whose turn called Brief.
  return messages.filter((_, i) => {
    const t = textIndexToTurn[i]
    return t === undefined || !turnsWithBrief.has(t)
  })
}

export function getNormalizedMessages(
  messages: MessageType[],
): NormalizedMessage[] {
  return normalizeMessages(messages).filter(isNotEmptyMessage)
}

export function getNormalizedToolUseIDs(
  normalizedMessages: NormalizedMessage[],
): Set<string> {
  return getToolUseIDs(normalizedMessages)
}

export function getStreamingToolUseMessages({
  streamingToolUses,
  inProgressToolUseIDs,
  normalizedToolUseIDs,
}: {
  streamingToolUses: StreamingToolUse[]
  inProgressToolUseIDs: Set<string>
  normalizedToolUseIDs: Set<string>
}): NormalizedMessage[] {
  return streamingToolUses
    .filter(
      stu =>
        !inProgressToolUseIDs.has(stu.contentBlock.id) &&
        !normalizedToolUseIDs.has(stu.contentBlock.id),
    )
    .flatMap(streamingToolUse => {
      const msg = createAssistantMessage({
        content: [streamingToolUse.contentBlock],
      })
      // Override randomUUID with deterministic value derived from content
      // block ID to prevent React key changes on every memo recomputation.
      // Same class of bug fixed in normalizeMessages:
      // fresh randomUUID → unstable React keys → component remounts →
      // Ink rendering corruption (overlapping text from stale DOM nodes).
      msg.uuid = deriveUUID(streamingToolUse.contentBlock.id as UUID, 0)
      return normalizeMessages([msg])
    })
}

export function getStreamingToolUseIDs(
  streamingToolUses: StreamingToolUse[],
): Set<string> {
  return new Set(streamingToolUses.map(_ => _.contentBlock.id))
}

export function getLatestBashOutputUUID(
  normalizedMessages: NormalizedMessage[],
): UUID | null {
  for (let i = normalizedMessages.length - 1; i >= 0; i--) {
    const msg = normalizedMessages[i]
    if (msg?.type === 'user') {
      const content = msg.message.content
      for (const block of content) {
        if (block.type === 'text') {
          const text = block.text
          if (
            text.startsWith('<bash-stdout') ||
            text.startsWith('<bash-stderr')
          ) {
            return msg.uuid
          }
        }
      }
    }
  }
  return null
}

export function shouldTruncateTranscriptMessages({
  isTranscriptMode,
  showAllInTranscript,
  virtualScrollRuntimeGate,
}: {
  isTranscriptMode: boolean
  showAllInTranscript: boolean
  virtualScrollRuntimeGate: boolean
}): boolean {
  return isTranscriptMode && !showAllInTranscript && !virtualScrollRuntimeGate
}

export function prepareMessagesForRender({
  normalizedMessages,
  streamingToolUseMessages,
  isTranscriptMode,
  isBriefOnly,
  shouldTruncate,
  tools,
  verbose,
  showInjectedContext,
}: {
  normalizedMessages: NormalizedMessage[]
  streamingToolUseMessages: NormalizedMessage[]
  isTranscriptMode: boolean
  isBriefOnly: boolean
  shouldTruncate: boolean
  tools: Tools
  verbose: boolean
  showInjectedContext: boolean
}): {
  collapsed: ReturnType<typeof collapseBackgroundBashNotifications>
  lookups: ReturnType<typeof buildMessageLookups>
  hasTruncatedMessages: boolean
  hiddenMessageCount: number
} {
  const messagesToShowNotTruncated = reorderMessagesInUI(
    normalizedMessages
      .filter(
        (msg): msg is Exclude<NormalizedMessage, ProgressMessageType> =>
          msg.type !== 'progress',
      )
      // drop attachment messages that render as null
      // (hook_success, hook_additional_context, hook_cancelled, etc.)
      // BEFORE counting/slicing so they don't inflate the "N messages"
      // count in ctrl-o or consume slots in the 200-message render cap.
      .filter(msg => !shouldHideAttachmentInUI(msg, showInjectedContext))
      .filter(_ =>
        shouldShowUserMessage(_, isTranscriptMode, showInjectedContext),
      ),
    streamingToolUseMessages as never,
  )
  // Three-tier filtering. Transcript mode (ctrl+o screen) is truly unfiltered.
  // Brief-only: SendUserMessage + user input only. Default: drop redundant
  // assistant text in turns where SendUserMessage was called (the model's
  // text is working-notes that duplicate the SendUserMessage content).
  const briefToolNames = [BRIEF_TOOL_NAME, SEND_USER_FILE_TOOL_NAME]
  // dropTextInBriefTurns should only trigger on SendUserMessage turns —
  // SendUserFile delivers a file without replacement text, so dropping
  // assistant text for file-only turns would leave the user with no context.
  const dropTextToolNames = [BRIEF_TOOL_NAME]
  const briefFiltered =
    briefToolNames.length > 0 && !isTranscriptMode
      ? isBriefOnly
        ? filterForBriefTool(messagesToShowNotTruncated, briefToolNames)
        : dropTextToolNames.length > 0
          ? dropTextInBriefTurns(messagesToShowNotTruncated, dropTextToolNames)
          : messagesToShowNotTruncated
      : messagesToShowNotTruncated

  const messagesToShow = shouldTruncate
    ? briefFiltered.slice(-MAX_MESSAGES_TO_SHOW_IN_TRANSCRIPT_MODE)
    : briefFiltered

  const hasTruncatedMessages =
    shouldTruncate &&
    briefFiltered.length > MAX_MESSAGES_TO_SHOW_IN_TRANSCRIPT_MODE

  const { messages: groupedMessages } = applyGrouping(
    messagesToShow,
    tools,
    verbose,
  )

  const collapsed = collapseBackgroundBashNotifications(
    collapseHookSummaries(collapseReadSearchGroups(groupedMessages, tools)),
    verbose,
  )

  const lookups = buildMessageLookups(normalizedMessages, messagesToShow)

  const hiddenMessageCount =
    messagesToShowNotTruncated.length - MAX_MESSAGES_TO_SHOW_IN_TRANSCRIPT_MODE

  return {
    collapsed,
    lookups,
    hasTruncatedMessages,
    hiddenMessageCount,
  }
}

/** Mutates anchorRef when the window needs to advance. */
export function computeSliceStart(
  collapsed: ReadonlyArray<{ uuid: string }>,
  anchorRef: { current: SliceAnchor },
  cap = MAX_MESSAGES_WITHOUT_VIRTUALIZATION,
  step = MESSAGE_CAP_STEP,
): number {
  const anchor = anchorRef.current
  const anchorIdx = anchor
    ? collapsed.findIndex(m => m.uuid === anchor.uuid)
    : -1
  // Anchor found → use it. Anchor lost → fall back to stored index
  // (clamped) so collapse-regrouping uuid churn doesn't reset to 0.
  let start =
    anchorIdx >= 0
      ? anchorIdx
      : anchor
        ? Math.min(anchor.idx, Math.max(0, collapsed.length - cap))
        : 0
  if (collapsed.length - start > cap + step) {
    start = collapsed.length - cap
  }
  // Refresh anchor from whatever lives at the current start — heals a
  // stale uuid after fallback and captures a new one after advancement.
  const msgAtStart = collapsed[start]
  if (
    msgAtStart &&
    (anchor?.uuid !== msgAtStart.uuid || anchor.idx !== start)
  ) {
    anchorRef.current = { uuid: msgAtStart.uuid, idx: start }
  } else if (!msgAtStart && anchor) {
    anchorRef.current = null
  }
  return start
}

export function sliceRenderableMessages<T extends { uuid: string }>({
  collapsed,
  renderRange,
  virtualScrollRuntimeGate,
  sliceAnchorRef,
}: {
  collapsed: T[]
  renderRange?: readonly [start: number, end: number]
  virtualScrollRuntimeGate: boolean
  sliceAnchorRef: { current: SliceAnchor }
}): T[] {
  // Safety cap for the non-virtualized render path. Applied here (not at
  // the JSX site) so renderMessageRow's index-based lookups and
  // dividerBeforeIndex compute on the same array. VirtualMessageList
  // never sees this slice — virtualScrollRuntimeGate is constant for the
  // component's lifetime (scrollRef is either always passed or never).
  // renderRange is first: the chunked export path slices the
  // post-grouping array so each chunk gets correct tool-call grouping.
  const sliceStart = !virtualScrollRuntimeGate
    ? computeSliceStart(collapsed, sliceAnchorRef)
    : 0
  return renderRange
    ? collapsed.slice(renderRange[0], renderRange[1])
    : sliceStart > 0
      ? collapsed.slice(sliceStart)
      : collapsed
}

export function getDividerBeforeIndex(
  unseenDivider: { firstUnseenUuid: string } | undefined,
  renderableMessages: ReadonlyArray<{ uuid: string }>,
): number {
  // Divider insertion point: first renderableMessage whose uuid shares the
  // 24-char prefix with firstUnseenUuid (deriveUUID keeps the first 24
  // chars of the source message uuid, so this matches any block from it).
  if (!unseenDivider) return -1
  const prefix = unseenDivider.firstUnseenUuid.slice(0, 24)
  return renderableMessages.findIndex(m => m.uuid.slice(0, 24) === prefix)
}

/** Key for click-to-expand: tool_use_id where available (so tool_use + its
 *  tool_result expand together), else uuid for groups/thinking. */
export function expandKey(msg: RenderableMessage): string {
  return (
    (msg.type === 'assistant' || msg.type === 'user'
      ? getToolUseID(msg)
      : null) ?? msg.uuid
  )
}

export function isMessageClickable({
  msg,
  tools,
  showInjectedContext,
  lookups,
}: {
  msg: RenderableMessage
  tools: Tools
  showInjectedContext: boolean
  lookups: ReturnType<typeof buildMessageLookups>
}): boolean {
  if (msg.type === 'collapsed_read_search') return true
  if (msg.type === 'attachment' && msg.attachment.type === 'session_handover') {
    return true
  }
  if (msg.type === 'user' && msg.isCompactSummary) return true
  if (showInjectedContext) {
    if (msg.type === 'attachment') {
      return attachmentHasSystemReminder(msg.attachment)
    }
    if (msg.type === 'user' && isInjectedContextText(msg)) return true
  }
  if (msg.type === 'assistant') {
    const first = msg.message.content[0]
    // In-progress tool_use rows are clickable when the tool reports it
    // has more to show via isProgressTruncated (e.g., a live tail of a
    // background task's output). Verbose propagation in the row map
    // already passes verbose=true to renderToolUseProgressMessage when
    // the row is expanded.
    if (first?.type === 'tool_use') {
      const tool = findToolByName(tools, first.name)
      return tool?.isProgressTruncated?.() ?? false
    }
    if (first?.type === 'reasoning' && (first as { text?: string }).text) {
      return true
    }
    return false
  }
  if (msg.type !== 'user') return false
  const b = msg.message.content[0]
  if (b?.type !== 'tool_result' || !msg.toolUseResult) return false

  if (b.is_error) {
    return true
  }

  const name = lookups.toolUseByToolUseID.get(b.tool_use_id)?.name
  const tool = name ? findToolByName(tools, name) : undefined
  return tool?.isResultTruncated?.(msg.toolUseResult as never) ?? false
}

export function extractSearchTextForMessage({
  msg,
  tools,
  lookups,
}: {
  msg: RenderableMessage
  tools: Tools
  lookups: ReturnType<typeof buildMessageLookups>
}): string {
  // Search indexing: for tool_result messages, look up the Tool and use
  // its extractSearchText — tool-owned, precise, matches what
  // renderToolResultMessage shows. Falls back to renderableSearchText
  // (duck-types toolUseResult) for tools that haven't implemented it,
  // and for all non-tool-result message types. The drift-catcher test
  // (toolSearchText.test.tsx) renders + compares to keep these in sync.
  //
  // A second-React-root reconcile approach was tried and ruled out
  // (measured 3.1ms/msg, growing — flushSyncWork processes all roots;
  // component hooks mutate shared state → main root accumulates updates).
  let text = renderableSearchText(msg)
  // If this is a tool_result message and the tool implements
  // extractSearchText, prefer that — it's precise (tool-owned)
  // vs renderableSearchText's field-name heuristic.
  if (
    msg.type === 'user' &&
    msg.toolUseResult &&
    Array.isArray(msg.message.content)
  ) {
    const tr = msg.message.content.find(b => b.type === 'tool_result')
    if (tr && 'tool_use_id' in tr) {
      const tu = lookups.toolUseByToolUseID.get(tr.tool_use_id)
      const tool = tu && findToolByName(tools, tu.name)
      const extracted = tool?.extractSearchText?.(msg.toolUseResult as never)
      // undefined = tool didn't implement → keep heuristic. Empty
      // string = tool says "nothing to index" → respect that.
      if (extracted !== undefined) text = extracted
    }
  }
  // Cache LOWERED: setSearchQuery's hot loop indexOfs per keystroke.
  // Lowering here (once, at warm) vs there (every keystroke) trades
  // ~same steady-state memory for zero per-keystroke alloc. Cache
  // GC's with messages on transcript exit. Tool methods return raw;
  // renderableSearchText already lowercases (redundant but cheap).
  return text.toLowerCase()
}

export function isTerminalProgressBarEnabled(): boolean {
  return getInitialSettings().terminalProgressBarEnabled ?? true
}

export function getProgressState(
  hasToolsInProgress: boolean,
  progressEnabled: boolean,
): 'indeterminate' | 'completed' | null {
  return progressEnabled
    ? hasToolsInProgress
      ? 'indeterminate'
      : 'completed'
    : null
}

export function isStreamingThinkingVisible(
  streamingThinking: { isStreaming: boolean } | null | undefined,
): boolean {
  if (!streamingThinking) return false
  return streamingThinking.isStreaming
}

export function shouldRenderStatically(
  message: RenderableMessageType,
  streamingToolUseIDs: Set<string>,
  inProgressToolUseIDs: Set<string>,
  siblingToolUseIDs: ReadonlySet<string>,
  screen: Screen,
  lookups: ReturnType<typeof buildMessageLookups>,
): boolean {
  if (screen === 'transcript') {
    return true
  }
  switch (message.type) {
    case 'attachment':
    case 'user':
    case 'assistant': {
      if (message.type === 'assistant') {
        const block = message.message.content[0]
        if (block?.type === 'server_tool_use') {
          return lookups.resolvedToolUseIDs.has(block.id)
        }
      }
      const toolUseID = getToolUseID(message)
      if (!toolUseID) {
        return true
      }
      if (streamingToolUseIDs.has(toolUseID)) {
        return false
      }
      if (inProgressToolUseIDs.has(toolUseID)) {
        return false
      }

      // Check if there are any unresolved PostToolUse hooks for this tool use
      // If so, keep the message transient so the HookProgressMessage can update
      if (hasUnresolvedHooksFromLookup(toolUseID, 'PostToolUse', lookups)) {
        return false
      }

      return every(siblingToolUseIDs, lookups.resolvedToolUseIDs)
    }
    case 'system': {
      // api errors always render dynamically, since we hide
      // them as soon as we see another non-error message.
      return message.subtype !== 'api_error'
    }
    case 'grouped_tool_use': {
      const allResolved = message.messages.every(msg => {
        const content = msg.message.content[0]
        return (
          content?.type === 'tool_use' &&
          lookups.resolvedToolUseIDs.has(content.id)
        )
      })
      return allResolved
    }
    case 'collapsed_read_search': {
      // In prompt mode, never mark as static to prevent flicker between API turns
      // (In transcript mode, we already returned true at the top of this function)
      return false
    }
    default:
      return true
  }
}
