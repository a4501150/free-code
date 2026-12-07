import * as React from 'react'
import { memo, type ReactNode, useMemo, useRef } from 'react'
import { isCoordinatorMode } from '../../coordinator/coordinatorModeGate.js'
import { useSettings } from '../../hooks/useSettings.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import { useTerminalTaskEviction } from '../../hooks/useTerminalTaskEviction.js'
import { Box, Text } from '../../ink.js'
import { useAppState } from '../../state/AppState.js'
import type { ToolPermissionContext } from '../../Tool.js'
import type { Message } from '../../types/message.js'
import type { PromptInputMode, VimMode } from '../../types/textInputTypes.js'
import {
  CoordinatorTaskPanel,
  useCoordinatorTaskCount,
} from '../CoordinatorAgentStatus.js'
import {
  getLastAssistantMessageId,
  StatusLine,
  statusLineShouldDisplay,
} from '../StatusLine.js'
import { PromptInputFooterLeftSide } from './PromptInputFooterLeftSide.js'
import { PromptInputHelpMenu } from './PromptInputHelpMenu.js'

type Props = {
  exitMessage: {
    show: boolean
    key?: string
  }
  vimMode: VimMode | undefined
  mode: PromptInputMode
  toolPermissionContext: ToolPermissionContext
  helpOpen: boolean
  suppressHint: boolean
  isLoading: boolean
  tasksSelected: boolean
  isPasting?: boolean
  messages: Message[]
  isSearching: boolean
  historyQuery: string
  setHistoryQuery: (query: string) => void
  historyFailedMatch: boolean
  onOpenTasksDialog?: (taskId?: string) => void
  /**
   * Current conversation UUID. Used as a `key` on the rendered `StatusLine`
   * so that `/clear` / compaction (which bump `conversationId`) force the
   * status-line subtree to remount. Without the remount, a
   * React-conditionally-rendered StatusLine will retain stale cumulative
   * cache counters across the conversation-ID boundary — see the
   * scroll-repin gotcha in CLAUDE.md for the matching ScrollBox path.
   */
  conversationId: string
  /** Attached viewer: render the statusline panel only — no local
   *  transcript to derive `statusLineText` from. Forwarded to `StatusLine`. */
  statuslinePassive?: boolean
}

function PromptInputFooter({
  exitMessage,
  vimMode,
  mode,
  toolPermissionContext,
  helpOpen,
  suppressHint: suppressHintFromProps,
  isLoading,
  tasksSelected,
  isPasting = false,
  messages,
  isSearching,
  historyQuery,
  setHistoryQuery,
  historyFailedMatch,
  onOpenTasksDialog,
  conversationId,
  statuslinePassive,
}: Props): ReactNode {
  // Always-on eviction of finished subagent tasks — the coordinator panel's
  // own tick only mounts in coordinator/agent-panel mode, but this footer
  // renders in every interactive mode.
  useTerminalTaskEviction()
  const settings = useSettings()
  const { columns, rows } = useTerminalSize()
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const lastAssistantMessageId = useMemo(
    () => getLastAssistantMessageId(messages),
    [messages],
  )
  const isNarrow = columns < 80
  // The bottom slot is flexShrink:0, so every row here is a row stolen from
  // the ScrollBox. Drop the optional StatusLine first on short terminals.
  const isShort = rows < 24

  // Pill highlights when tasks is the active footer item AND no specific
  // agent row is selected. When coordinatorTaskIndex >= 0 the pointer has
  // moved into CoordinatorTaskPanel, so the pill should un-highlight.
  // coordinatorTaskCount === 0 covers the bash-only case (no agent rows
  // exist, pill is the only selectable item).
  const coordinatorTaskCount = useCoordinatorTaskCount()
  const coordinatorTaskIndex = useAppState(s => s.coordinatorTaskIndex)
  const pillSelected =
    tasksSelected && (coordinatorTaskCount === 0 || coordinatorTaskIndex < 0)

  // Hide `? for shortcuts` if the user has a custom status line, or during ctrl-r
  const suppressHint =
    suppressHintFromProps || statusLineShouldDisplay(settings) || isSearching

  if (helpOpen) {
    return (
      <PromptInputHelpMenu dimColor={true} fixedWidth={true} paddingX={2} />
    )
  }

  return (
    <>
      <Box
        flexDirection={isNarrow ? 'column' : 'row'}
        justifyContent={isNarrow ? 'flex-start' : 'space-between'}
        paddingX={2}
        gap={isNarrow ? 0 : 1}
      >
        <Box flexDirection="column" flexShrink={isNarrow ? 0 : 1}>
          {mode === 'prompt' &&
            !isShort &&
            !exitMessage.show &&
            !isPasting &&
            statusLineShouldDisplay(settings) && (
              <StatusLine
                key={conversationId}
                messagesRef={messagesRef}
                lastAssistantMessageId={lastAssistantMessageId}
                vimMode={vimMode}
                passive={statuslinePassive}
              />
            )}
          <PromptInputFooterLeftSide
            exitMessage={exitMessage}
            vimMode={vimMode}
            mode={mode}
            toolPermissionContext={toolPermissionContext}
            suppressHint={suppressHint}
            isLoading={isLoading}
            tasksSelected={pillSelected}
            isPasting={isPasting}
            isSearching={isSearching}
            historyQuery={historyQuery}
            setHistoryQuery={setHistoryQuery}
            historyFailedMatch={historyFailedMatch}
            onOpenTasksDialog={onOpenTasksDialog}
          />
        </Box>
      </Box>
      {isCoordinatorMode() || settings.showAgentPanel ? (
        <CoordinatorTaskPanel />
      ) : null}
    </>
  )
}

export default memo(PromptInputFooter)
