import { diagRenderedList } from '../utils/diag.js'
import chalk from 'chalk'
import type { RefObject } from 'react'
import * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Command } from '../commands.js'
import { BLACK_CIRCLE } from '../constants/figures.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { useTerminalNotification } from '../ink/useTerminalNotification.js'
import { Box, Text } from '../ink.js'
import { useShortcutDisplay } from '../keybindings/useShortcutDisplay.js'
import type { Screen } from '../types/repl.js'
import type { Tools } from '../Tool.js'
import type { AgentDefinitionsResult } from '../tools/AgentTool/loadAgentsDir.js'
import type {
  Message as MessageType,
  RenderableMessage,
} from '../types/message.js'
import {
  type StreamingThinking,
  type StreamingToolUse,
} from '../utils/messages.js'
import { plural } from '../utils/stringUtils.js'
import { Divider } from './design-system/Divider.js'
import type { UnseenDivider } from './FullscreenLayout.js'
import { LogoV2 } from './LogoV2/LogoV2.js'
import { StreamingMarkdown } from './Markdown.js'
import { MessageRow } from './MessageRow.js'
import { appendRenderOnlyTools } from './renderOnlyTools.js'
import {
  InVirtualListContext,
  type MessageActionsNav,
  MessageActionsSelectedContext,
  type MessageActionsState,
} from './messageActions.js'
import { AssistantThinkingMessage } from './messages/AssistantThinkingMessage.js'
import { isInjectedContextContinuation } from './messages/attachmentVisibility.js'
import {
  expandKey,
  extractSearchTextForMessage,
  getDividerBeforeIndex,
  getLatestBashOutputUUID,
  getNormalizedMessages,
  getNormalizedToolUseIDs,
  getProgressState,
  getStreamingToolUseIDs,
  getStreamingToolUseMessages,
  isMessageClickable,
  isStreamingThinkingVisible as isStreamingThinkingVisibleFor,
  isTerminalProgressBarEnabled,
  prepareMessagesForRender,
  shouldTruncateTranscriptMessages,
  sliceRenderableMessages,
  type SliceAnchor,
} from './messagesModel.js'
export {
  computeSliceStart,
  dropTextInBriefTurns,
  filterForBriefTool,
  shouldRenderStatically,
} from './messagesModel.js'
export type { SliceAnchor } from './messagesModel.js'
import { useShowInjectedContext } from '../hooks/useShowInjectedContext.js'
import { OffscreenFreeze } from './OffscreenFreeze.js'
import type { ToolUseConfirm } from './permissions/PermissionRequest.js'
import { StatusNotices } from './StatusNotices.js'
import type { JumpHandle } from './VirtualMessageList.js'

// Memoed logo header: this box is the FIRST sibling before all MessageRows
// in main-screen mode. If it becomes dirty on every Messages re-render,
// renderChildren's seenDirtyChild cascade disables prevScreen (blit) for
// ALL subsequent siblings — every MessageRow re-writes from scratch instead
// of blitting. In long sessions (~2800 messages) this is 150K+ writes/frame
// and pegs CPU at 100%. Memo on agentDefinitions so a new messages array
// doesn't invalidate the logo subtree. LogoV2/StatusNotices internally
// subscribe to useAppState/useSettings for their own updates.
const LogoHeader = React.memo(function LogoHeader({
  agentDefinitions,
}: {
  agentDefinitions: AgentDefinitionsResult | undefined
}): React.ReactNode {
  // LogoV2 has its own internal OffscreenFreeze (catches its useAppState
  // re-renders). This outer freeze catches agentDefinitions changes and any
  // future StatusNotices subscriptions while the header is in scrollback.
  return (
    <OffscreenFreeze>
      <Box flexDirection="column" gap={1}>
        <LogoV2 />
        <React.Suspense fallback={null}>
          <StatusNotices agentDefinitions={agentDefinitions} />
        </React.Suspense>
      </Box>
    </OffscreenFreeze>
  )
})

import { VirtualMessageList } from './VirtualMessageList.js'
import type * as DomTypes from '../ink/dom.js'
import type * as RenderToScreenTypes from '../ink/render-to-screen.js'

type Props = {
  messages: MessageType[]
  tools: Tools
  commands: Command[]
  verbose: boolean
  toolJSX: {
    jsx: React.ReactNode | null
    shouldHidePromptInput: boolean
    shouldContinueAnimation?: true
  } | null
  toolUseConfirmQueue: ToolUseConfirm[]
  inProgressToolUseIDs: Set<string>
  isMessageSelectorVisible: boolean
  conversationId: string
  screen: Screen
  streamingToolUses: StreamingToolUse[]
  showAllInTranscript?: boolean
  agentDefinitions?: AgentDefinitionsResult
  onOpenRateLimitOptions?: () => void
  /** Hide the logo/header - used for subagent zoom view */
  hideLogo?: boolean
  isLoading: boolean
  /** Streaming thinking content (live updates, not frozen) */
  streamingThinking?: StreamingThinking | null
  /** Streaming text preview (rendered as last item so transition to final message is positionally seamless) */
  streamingText?: string | null
  isBriefOnly?: boolean
  /** Fullscreen-mode "─── N new ───" divider. Renders before the first
   *  renderableMessage derived from firstUnseenUuid (matched by the 24-char
   *  prefix that deriveUUID preserves). */
  unseenDivider?: UnseenDivider
  /** Fullscreen-mode ScrollBox handle. Enables React-level virtualization when present. */
  scrollRef?: RefObject<ScrollBoxHandle | null>
  /** Fullscreen-mode: enable sticky-prompt tracking (writes via ScrollChromeContext). */
  trackStickyPrompt?: boolean
  /** Transcript search: jump-to-index + setSearchQuery/nextMatch/prevMatch. */
  jumpRef?: RefObject<JumpHandle | null>
  /** Transcript search: fires when match count/position changes. */
  onSearchMatchesChange?: (count: number, current: number) => void
  /** Paint an existing DOM subtree to fresh Screen, scan. Element comes
   *  from the main tree (all real providers). Message-relative positions. */
  scanElement?: (el: DomTypes.DOMElement) => RenderToScreenTypes.MatchPosition[]
  /** Position-based CURRENT highlight. positions stable (msg-relative),
   *  rowOffset tracks scroll. null clears. */
  setPositions?: (
    state: {
      positions: RenderToScreenTypes.MatchPosition[]
      rowOffset: number
      currentIdx: number
    } | null,
  ) => void
  /** In-transcript cursor; expanded overrides verbose for selected message. */
  cursor?: MessageActionsState | null
  setCursor?: (cursor: MessageActionsState | null) => void
  /** Passed through to VirtualMessageList (heightCache owns visibility). */
  cursorNavRef?: React.Ref<MessageActionsNav>
  /** Render only collapsed.slice(start, end). For chunked headless export
   *  (streamRenderedMessages in exportRenderer.tsx): prep runs on the FULL
   *  messages array so grouping/lookups are correct, but only this slice
   *  chunk instead of the full session. The logo renders only for chunk 0
   *  (start === 0); later chunks are mid-stream continuations.
   *  Measured Mar 2026: 538-msg session, 20 slices → −55% plateau RSS. */
  renderRange?: readonly [start: number, end: number]
}

const MessagesImpl = ({
  messages,
  tools: requestTools,
  commands,
  verbose,
  toolJSX,
  toolUseConfirmQueue,
  inProgressToolUseIDs,
  isMessageSelectorVisible,
  conversationId,
  screen,
  streamingToolUses,
  showAllInTranscript = false,
  agentDefinitions,
  onOpenRateLimitOptions,
  hideLogo = false,
  isLoading,
  streamingThinking,
  streamingText,
  isBriefOnly = false,
  unseenDivider,
  scrollRef,
  trackStickyPrompt,
  jumpRef,
  onSearchMatchesChange,
  scanElement,
  setPositions,
  cursor = null,
  setCursor,
  cursorNavRef,
  renderRange,
}: Props): React.ReactNode => {
  const { columns } = useTerminalSize()
  const showInjectedContext = useShowInjectedContext()
  const toggleShowAllShortcut = useShortcutDisplay(
    'transcript:toggleShowAll',
    'Transcript',
  )

  // Subagent-only tools (FinishRun) appear in agent transcripts this process
  // renders but never in the request toolset — augment at render time only.
  const tools = useMemo(
    () => appendRenderOnlyTools(requestTools),
    [requestTools],
  )

  const normalizedMessages = useMemo(
    () => getNormalizedMessages(messages),
    [messages],
  )

  const isStreamingThinkingVisible = useMemo(
    () => isStreamingThinkingVisibleFor(streamingThinking),
    [streamingThinking],
  )

  const [streamingThinkingExpanded, setStreamingThinkingExpanded] =
    useState(false)
  useEffect(() => {
    if (!isStreamingThinkingVisible) setStreamingThinkingExpanded(false)
  }, [isStreamingThinkingVisible])

  const latestBashOutputUUID = useMemo(
    () => getLatestBashOutputUUID(normalizedMessages),
    [normalizedMessages],
  )

  // streamingToolUses updates on every input_json_delta while normalizedMessages
  // stays stable — precompute the Set so the filter is O(k) not O(n×k) per chunk.
  const normalizedToolUseIDs = useMemo(
    () => getNormalizedToolUseIDs(normalizedMessages),
    [normalizedMessages],
  )

  const syntheticStreamingToolUseMessages = useMemo(
    () =>
      getStreamingToolUseMessages({
        streamingToolUses,
        inProgressToolUseIDs,
        normalizedToolUseIDs,
      }),
    [streamingToolUses, inProgressToolUseIDs, normalizedToolUseIDs],
  )

  const isTranscriptMode = screen === 'transcript'
  // Virtual scroll replaces the transcript cap: everything is scrollable and
  // memory is bounded by the mounted-item count, not the total. scrollRef is
  // only passed for the main message list (REPL.tsx gates it), so scrollRef's
  // presence is the signal.
  const virtualScrollRuntimeGate = scrollRef != null
  const shouldTruncate = shouldTruncateTranscriptMessages({
    isTranscriptMode,
    showAllInTranscript,
    virtualScrollRuntimeGate,
  })

  // Anchor for the first rendered message in the non-virtualized cap slice.
  // Monotonic advance only — mutation during render is idempotent (safe
  // under StrictMode double-render). See MAX_MESSAGES_WITHOUT_VIRTUALIZATION
  // comment above for why this replaced count-based slicing.
  const sliceAnchorRef = useRef<SliceAnchor>(null)

  // Expensive message transforms — filter, reorder, group, collapse, lookups.
  // All O(n) over 27k messages. Split from the renderRange slice so scrolling
  // (which only changes renderRange) doesn't re-run these. Previously this
  // useMemo included renderRange → every scroll rebuilt 6 Maps over 27k
  // messages + 4 filter/map passes = ~50ms alloc per scroll → GC pressure →
  // 100-173ms stop-the-world pauses on the 1GB heap.
  const { collapsed, lookups, hasTruncatedMessages, hiddenMessageCount } =
    useMemo(() => {
      const result = prepareMessagesForRender({
        normalizedMessages,
        streamingToolUseMessages: syntheticStreamingToolUseMessages,
        isTranscriptMode,
        isBriefOnly,
        shouldTruncate,
        tools,
        verbose,
        showInjectedContext,
      })

      diagRenderedList(
        result.collapsed as unknown as { uuid: string; type: string }[],
        syntheticStreamingToolUseMessages.length,
      )

      return result
    }, [
      verbose,
      normalizedMessages,
      isTranscriptMode,
      syntheticStreamingToolUseMessages,
      shouldTruncate,
      tools,
      isBriefOnly,
      showInjectedContext,
    ])

  // The session-context block (CLAUDE.md, git status, date) renders through
  // its persisted user_context_snapshot attachment — a reminder row at the
  // position it was announced, like every other injected-context carrier.

  // Cheap slice — only runs when scroll range or slice config changes.
  const renderableMessages = useMemo(
    () =>
      sliceRenderableMessages({
        collapsed,
        renderRange,
        virtualScrollRuntimeGate,
        sliceAnchorRef,
      }),
    [collapsed, renderRange, virtualScrollRuntimeGate],
  )

  const streamingToolUseIDs = useMemo(
    () => getStreamingToolUseIDs(streamingToolUses),
    [streamingToolUses],
  )

  const dividerBeforeIndex = useMemo(
    () => getDividerBeforeIndex(unseenDivider, renderableMessages),
    [unseenDivider, renderableMessages],
  )

  const selectedIdx = useMemo(() => {
    if (!cursor) return -1
    return renderableMessages.findIndex(m => m.uuid === cursor.uuid)
  }, [cursor, renderableMessages])

  // Fullscreen: click a message to toggle verbose rendering for it. Keyed by
  // tool_use_id where available so a tool_use and its tool_result (separate
  // rows) expand together; falls back to uuid for groups/thinking. Stale keys
  // are harmless — they never match anything in renderableMessages.
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const onItemClick = useCallback((msg: RenderableMessage) => {
    const k = expandKey(msg)
    // Expanding grows the transcript below the clicked row — hold the view
    // so the sticky bottom-follow doesn't jump it by the growth.
    scrollRef?.current?.holdNextGrowth()
    setExpandedKeys(prev => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scrollRef is a stable ref object
  }, [])
  const isItemExpanded = useCallback(
    (msg: RenderableMessage) =>
      expandedKeys.size > 0 && expandedKeys.has(expandKey(msg)),
    [expandedKeys],
  )
  // Only hover/click messages where the verbose toggle reveals more:
  // collapsed read/search groups, or tool results that self-report truncation
  // via isResultTruncated. Callback must be stable across message updates: if
  // its identity (or return value) flips during streaming, onMouseEnter
  // attaches after the mouse is already inside → hover never fires. tools is
  // session-stable; lookups is read via ref so the callback doesn't churn on
  // every new message.
  const lookupsRef = useRef(lookups)
  lookupsRef.current = lookups
  const isItemClickable = useCallback(
    (msg: RenderableMessage): boolean =>
      isMessageClickable({
        msg,
        tools,
        showInjectedContext,
        lookups: lookupsRef.current,
      }),
    [tools, showInjectedContext],
  )

  const canAnimate =
    (!toolJSX || !!toolJSX.shouldContinueAnimation) &&
    !toolUseConfirmQueue.length &&
    !isMessageSelectorVisible

  const hasToolsInProgress = inProgressToolUseIDs.size > 0

  // Report progress to terminal (for terminals that support OSC 9;4)
  const { progress } = useTerminalNotification()
  const prevProgressState = useRef<string | null>(null)
  const progressEnabled = isTerminalProgressBarEnabled()
  useEffect(() => {
    const state = getProgressState(hasToolsInProgress, progressEnabled)
    if (prevProgressState.current === state) return
    prevProgressState.current = state
    progress(state)
  }, [progress, progressEnabled, hasToolsInProgress])
  useEffect(() => {
    return () => progress(null)
  }, [progress])

  const messageKey = useCallback(
    (msg: RenderableMessage) => `${msg.uuid}-${conversationId}`,
    [conversationId],
  )

  const renderMessageRow = (msg: RenderableMessage, index: number) => {
    const previous = index > 0 ? renderableMessages[index - 1] : undefined
    const isUserContinuation = msg.type === 'user' && previous?.type === 'user'
    const k = messageKey(msg)
    const row = (
      <MessageRow
        key={k}
        message={msg}
        isUserContinuation={isUserContinuation}
        isInjectedContextContinuation={isInjectedContextContinuation(
          msg,
          previous,
          showInjectedContext,
        )}
        tools={tools}
        commands={commands}
        verbose={
          verbose ||
          isItemExpanded(msg) ||
          (cursor?.expanded === true && index === selectedIdx)
        }
        inProgressToolUseIDs={inProgressToolUseIDs}
        streamingToolUseIDs={streamingToolUseIDs}
        screen={screen}
        canAnimate={canAnimate}
        onOpenRateLimitOptions={onOpenRateLimitOptions}
        latestBashOutputUUID={latestBashOutputUUID}
        columns={columns}
        isLoading={isLoading}
        lookups={lookups}
        showInjectedContext={showInjectedContext}
      />
    )

    // Per-row Provider — only 2 rows re-render on selection change.
    // Wrapped BEFORE divider branch so both return paths get it.
    const wrapped = (
      <MessageActionsSelectedContext.Provider
        key={k}
        value={index === selectedIdx}
      >
        {row}
      </MessageActionsSelectedContext.Provider>
    )

    if (unseenDivider && index === dividerBeforeIndex) {
      return [
        <Box key="unseen-divider" marginTop={1}>
          <Divider
            title={`${unseenDivider.count} new ${plural(unseenDivider.count, 'message')}`}
            width={columns}
            color="inactive"
          />
        </Box>,
        wrapped,
      ]
    }
    return wrapped
  }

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
  const searchTextCache = useRef(new WeakMap<RenderableMessage, string>())
  const extractSearchText = useCallback(
    (msg: RenderableMessage): string => {
      const cached = searchTextCache.current.get(msg)
      if (cached !== undefined) return cached
      const lowered = extractSearchTextForMessage({ msg, tools, lookups })
      searchTextCache.current.set(msg, lowered)
      return lowered
    },
    [tools, lookups],
  )

  return (
    <>
      {!hideLogo && !(renderRange && renderRange[0] > 0) && (
        <LogoHeader agentDefinitions={agentDefinitions} />
      )}

      {hasTruncatedMessages && (
        <Divider
          title={`${toggleShowAllShortcut} to show ${chalk.bold(hiddenMessageCount)} previous messages`}
          width={columns}
        />
      )}

      {isTranscriptMode && showAllInTranscript && hiddenMessageCount > 0 && (
        <Divider
          title={`${toggleShowAllShortcut} to hide ${chalk.bold(hiddenMessageCount)} previous messages`}
          width={columns}
        />
      )}

      {/* flatMap inserts the unseen-divider as a separate keyed sibling so
          (a) non-fullscreen renders pay no per-message Fragment wrap, and
          (b) divider toggle in fullscreen preserves all MessageRows by key.
          Pre-compute derived values instead of passing renderableMessages to
          each row - React Compiler pins props in the fiber's memoCache, so
          passing the array would accumulate every historical version
          (~1-2MB over a 7-turn session). */}
      {virtualScrollRuntimeGate ? (
        <InVirtualListContext.Provider value={true}>
          <VirtualMessageList
            messages={renderableMessages}
            scrollRef={scrollRef}
            columns={columns}
            itemKey={messageKey}
            renderItem={renderMessageRow}
            onItemClick={onItemClick}
            isItemClickable={isItemClickable}
            isItemExpanded={isItemExpanded}
            trackStickyPrompt={trackStickyPrompt}
            selectedIndex={selectedIdx >= 0 ? selectedIdx : undefined}
            cursorNavRef={cursorNavRef}
            setCursor={setCursor}
            jumpRef={jumpRef}
            onSearchMatchesChange={onSearchMatchesChange}
            scanElement={scanElement}
            setPositions={setPositions}
            extractSearchText={extractSearchText}
          />
        </InVirtualListContext.Provider>
      ) : (
        renderableMessages.flatMap(renderMessageRow)
      )}

      {isStreamingThinkingVisible && streamingThinking && !isBriefOnly && (
        <Box
          marginTop={1}
          onClick={() => setStreamingThinkingExpanded(prev => !prev)}
        >
          <AssistantThinkingMessage
            param={{
              type: 'reasoning' as const,
              text: streamingThinking.thinking,
            }}
            addMargin={false}
            isTranscriptMode={screen === 'transcript'}
            verbose={streamingThinkingExpanded || verbose}
            isStreaming={streamingThinking.isStreaming}
            durationMs={streamingThinking.durationMs}
          />
        </Box>
      )}

      {streamingText && !isBriefOnly && (
        <Box
          alignItems="flex-start"
          flexDirection="row"
          marginTop={1}
          width="100%"
        >
          <Box flexDirection="row">
            <Box minWidth={2}>
              <Text color="text">{BLACK_CIRCLE}</Text>
            </Box>
            <Box flexDirection="column">
              <StreamingMarkdown>{streamingText}</StreamingMarkdown>
            </Box>
          </Box>
        </Box>
      )}
    </>
  )
}

// Custom comparator to prevent unnecessary re-renders during streaming.
// Default React.memo does shallow comparison which fails when:
// 1. onOpenRateLimitOptions callback is recreated (doesn't affect render output)
// 2. streamingToolUses array is recreated on every delta, but only contentBlock matters for rendering
// 3. streamingThinking changes on every delta - we DO want to re-render for this
function setsEqual<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) return false
  for (const item of a) {
    if (!b.has(item)) return false
  }
  return true
}

export const Messages = React.memo(MessagesImpl, (prev, next) => {
  const keys = Object.keys(prev) as (keyof typeof prev)[]
  for (const key of keys) {
    if (
      key === 'onOpenRateLimitOptions' ||
      key === 'scrollRef' ||
      key === 'trackStickyPrompt' ||
      key === 'setCursor' ||
      key === 'cursorNavRef' ||
      key === 'jumpRef' ||
      key === 'onSearchMatchesChange' ||
      key === 'scanElement' ||
      key === 'setPositions'
    )
      continue
    if (prev[key] !== next[key]) {
      if (key === 'streamingToolUses') {
        const p = prev.streamingToolUses
        const n = next.streamingToolUses
        if (
          p.length === n.length &&
          p.every((item, i) => item.contentBlock === n[i]?.contentBlock)
        ) {
          continue
        }
      }
      if (key === 'inProgressToolUseIDs') {
        if (setsEqual(prev.inProgressToolUseIDs, next.inProgressToolUseIDs)) {
          continue
        }
      }
      if (key === 'unseenDivider') {
        const p = prev.unseenDivider
        const n = next.unseenDivider
        if (
          p?.firstUnseenUuid === n?.firstUnseenUuid &&
          p?.count === n?.count
        ) {
          continue
        }
      }
      if (key === 'tools') {
        const p = prev.tools
        const n = next.tools
        if (
          p.length === n.length &&
          p.every((tool, i) => tool.name === n[i]?.name)
        ) {
          continue
        }
      }
      return false
    }
  }
  return true
})
