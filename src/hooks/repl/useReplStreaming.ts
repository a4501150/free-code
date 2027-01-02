import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import * as webuiAttachModule from '../../server/hostSingleton.js'
import { count } from '../../utils/array.js'
import { truncateToWidth } from '../../utils/format.js'
import { hasCursorUpViewportYankBug } from '../../ink/terminal.js'
import { endInteractionSpan } from '../../utils/telemetry/sessionTracing.js'
import { extractBashToolsFromMessages } from '../../utils/queryHelpers.js'
import { getTipToShowOnSpinner } from '../../services/tips/tipScheduler.js'
import type { SpinnerMode } from '../../components/Spinner.js'
import {
  applyStreamApiMetricsUpdate,
  createStreamApiMetrics,
  type StreamingToolUse,
  type StreamingThinking,
  type StreamApiMetrics,
  type StreamApiMetricsUpdate,
} from '../../utils/messages.js'
import type {
  Message as MessageType,
  ProgressMessage,
} from '../../types/message.js'
import type { HookProgress } from '../../types/hooks.js'
import type { ThemeName, Theme } from '../../utils/theme.js'

export function useReplStreaming({
  messagesRef,
  messages,
  inProgressToolUseIDs,
  setAppState,
  theme,
  reducedMotion,
  bashTools,
  bashToolsProcessedIdx,
  readFileState,
}: {
  messagesRef: React.RefObject<MessageType[]>
  messages: MessageType[]
  inProgressToolUseIDs: Set<string>
  setAppState: (fn: (prev: any) => any) => void
  theme: ThemeName
  reducedMotion: boolean
  bashTools: React.RefObject<Set<string>>
  bashToolsProcessedIdx: React.RefObject<number>
  readFileState: React.RefObject<any>
}) {
  const [streamMode, setStreamMode] = useState<SpinnerMode>('responding')
  const streamModeRef = useRef(streamMode)
  streamModeRef.current = streamMode

  const [streamingToolUses, setStreamingToolUsesState] = useState<
    StreamingToolUse[]
  >([])
  const streamingToolUsesRef = useRef<StreamingToolUse[]>([])
  // Every setter call also folds the resolved array into the attach host's
  // streaming preview (a no-op unless a viewer is attached), so the wire
  // draft mirrors what the classic REPL paints.
  const setStreamingToolUses = useCallback(
    (value: React.SetStateAction<StreamingToolUse[]>) => {
      const next =
        typeof value === 'function'
          ? value(streamingToolUsesRef.current)
          : value
      if (next === streamingToolUsesRef.current) return
      streamingToolUsesRef.current = next
      setStreamingToolUsesState(next)
      webuiAttachModule.publishAttachStream({
        tools: next.map(use => ({
          toolName: use.contentBlock.name,
          toolUseId: use.contentBlock.id,
          partialJson: use.unparsedToolInput,
        })),
      })
    },
    [],
  )
  const [streamingThinking, setStreamingThinkingState] =
    useState<StreamingThinking | null>(null)
  const streamingThinkingRef = useRef<StreamingThinking | null>(null)
  const setStreamingThinking = useCallback(
    (value: React.SetStateAction<StreamingThinking | null>) => {
      const next =
        typeof value === 'function'
          ? value(streamingThinkingRef.current)
          : value
      if (next === streamingThinkingRef.current) return
      streamingThinkingRef.current = next
      setStreamingThinkingState(next)
      webuiAttachModule.publishAttachStream({
        thinking: next?.thinking ?? null,
      })
    },
    [],
  )

  // Auto-hide streaming thinking after 30 seconds of being completed
  useEffect(() => {
    if (
      streamingThinking &&
      !streamingThinking.isStreaming &&
      streamingThinking.streamingEndedAt
    ) {
      const elapsed = Date.now() - streamingThinking.streamingEndedAt
      const remaining = 30000 - elapsed
      if (remaining > 0) {
        const timer = setTimeout(setStreamingThinking, remaining, null)
        return () => clearTimeout(timer)
      } else {
        setStreamingThinking(null)
      }
    }
  }, [streamingThinking])

  const [streamingText, setStreamingTextStateRaw] = useState<string | null>(
    null,
  )
  // The publish point for text previews: both the direct setter and the
  // coalesced flush funnel here, so the wire draft never lags the painted
  // text.
  const setStreamingTextState = useCallback((text: string | null) => {
    setStreamingTextStateRaw(text)
    webuiAttachModule.publishAttachStream({ text })
  }, [])
  const showStreamingText = !reducedMotion && !hasCursorUpViewportYankBug()

  // Text deltas arrive per token; each state set re-renders the streaming
  // subtree and copies the whole growing string. Pure appends are coalesced
  // into a ~20fps flush; clears/replacements (which the transcript-message
  // transition depends on) still land synchronously.
  const STREAMING_TEXT_FLUSH_MS = 50
  const streamingTextRef = useRef<string | null>(null)
  const pendingTextRef = useRef<string | null | undefined>(undefined)
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const setStreamingText = useCallback((text: string | null) => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
    pendingTextRef.current = undefined
    if (text === streamingTextRef.current) return
    streamingTextRef.current = text
    setStreamingTextState(text)
  }, [])

  const flushStreamingText = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
    const next = pendingTextRef.current
    pendingTextRef.current = undefined
    if (next === undefined || next === streamingTextRef.current) return
    streamingTextRef.current = next
    setStreamingTextState(next)
  }, [])

  useEffect(() => {
    return () => {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current)
      }
    }
  }, [])

  // Synchronous read of the latest streamed text, including deltas queued in
  // pendingTextRef but not yet flushed to React state. Cancel snapshots use
  // this so the last flush window of tokens is not dropped.
  const getLatestStreamingText = useCallback(
    () => pendingTextRef.current ?? streamingTextRef.current,
    [],
  )

  const onStreamingText = useCallback(
    (f: (current: string | null) => string | null) => {
      const current = getLatestStreamingText()
      const next = f(current)
      if (!showStreamingText) {
        // Painting is suppressed (reduced motion / cursor-up bug), but refs
        // still track the latest text so cancel snapshots keep the partial.
        pendingTextRef.current = undefined
        streamingTextRef.current = next
        return
      }
      if (
        current !== null &&
        typeof next === 'string' &&
        next.startsWith(current)
      ) {
        pendingTextRef.current = next
        if (flushTimerRef.current === null) {
          flushTimerRef.current = setTimeout(
            flushStreamingText,
            STREAMING_TEXT_FLUSH_MS,
          )
        }
        return
      }
      // Clear or replacement (message boundary / reset): must land now so
      // the streaming text and the finalized message swap in one render.
      setStreamingText(next)
    },
    [
      getLatestStreamingText,
      showStreamingText,
      flushStreamingText,
      setStreamingText,
    ],
  )

  const visibleStreamingText = useMemo(
    () =>
      streamingText && showStreamingText
        ? streamingText.substring(0, streamingText.lastIndexOf('\n') + 1) ||
          null
        : null,
    [streamingText, showStreamingText],
  )

  const responseLengthRef = useRef(0)
  // Published by the main stream (message_start/deltas/message_delta/stop)
  // for the spinner's prefill and decode rates. Resets with responseLength so
  // each turn starts from zero; non-API content additions (subagents, hooks,
  // compaction) only bump responseLength and never enter these rates.
  const apiMetricsRef = useRef<StreamApiMetrics>(createStreamApiMetrics())
  const setResponseLength = useCallback((f: (prev: number) => number) => {
    const next = f(responseLengthRef.current)
    responseLengthRef.current = next
    if (next === 0) {
      apiMetricsRef.current = createStreamApiMetrics()
    }
  }, [])
  const onApiMetrics = useCallback((update: StreamApiMetricsUpdate) => {
    applyStreamApiMetricsUpdate(apiMetricsRef.current, update)
  }, [])

  const [spinnerMessage, setSpinnerMessage] = useState<string | null>(null)
  const [spinnerColor, setSpinnerColor] = useState<keyof Theme | null>(null)
  const [spinnerShimmerColor, setSpinnerShimmerColor] = useState<
    keyof Theme | null
  >(null)
  const [compactingStartTime, setCompactingStartTime] = useState<number | null>(
    null,
  )

  const [hasInterruptibleToolInProgressRef] = useState(() => ({
    current: false,
  }))

  const tipPickedThisTurnRef = useRef(false)
  const pickNewSpinnerTip = useCallback(() => {
    if (tipPickedThisTurnRef.current) return
    tipPickedThisTurnRef.current = true
    const newMessages = messagesRef.current.slice(bashToolsProcessedIdx.current)
    for (const tool of extractBashToolsFromMessages(newMessages)) {
      bashTools.current.add(tool)
    }
    bashToolsProcessedIdx.current = messagesRef.current.length
    void getTipToShowOnSpinner({
      readFileState: readFileState.current,
      bashTools: bashTools.current,
    }).then(async tip => {
      if (tip) {
        const content = await tip.content({ theme })
        setAppState(prev => ({
          ...prev,
          spinnerTip: content,
        }))
      } else {
        setAppState(prev => {
          if (prev.spinnerTip === undefined) return prev
          return { ...prev, spinnerTip: undefined }
        })
      }
    })
  }, [
    setAppState,
    theme,
    messagesRef,
    bashTools,
    bashToolsProcessedIdx,
    readFileState,
  ])

  const resetStreamingState = useCallback(() => {
    setStreamingToolUses([])
    setStreamingText(null)
    webuiAttachModule.publishAttachStream({ reset: true })
    responseLengthRef.current = 0
    apiMetricsRef.current = createStreamApiMetrics()
    setSpinnerMessage(null)
    setSpinnerColor(null)
    setSpinnerShimmerColor(null)
    setCompactingStartTime(null)
    pickNewSpinnerTip()
    endInteractionSpan()
  }, [pickNewSpinnerTip])

  const stopHookSpinnerSuffix = useMemo(() => {
    const progressMsgs = messages.filter(
      (m): m is ProgressMessage<HookProgress> =>
        m.type === 'progress' &&
        m.data.type === 'hook_progress' &&
        (m.data.hookEvent === 'Stop' || m.data.hookEvent === 'SubagentStop'),
    )
    if (progressMsgs.length === 0) return null

    const currentToolUseID = progressMsgs.at(-1)?.toolUseID
    if (!currentToolUseID) return null

    const hasSummaryForCurrentExecution = messages.some(
      m =>
        m.type === 'system' &&
        m.subtype === 'stop_hook_summary' &&
        m.toolUseID === currentToolUseID,
    )
    if (hasSummaryForCurrentExecution) return null

    const currentHooks = progressMsgs.filter(
      p => p.toolUseID === currentToolUseID,
    )
    const total = currentHooks.length

    const completedCount = count(messages, m => {
      if (m.type !== 'attachment') return false
      const attachment = m.attachment
      return (
        'hookEvent' in attachment &&
        (attachment.hookEvent === 'Stop' ||
          attachment.hookEvent === 'SubagentStop') &&
        'toolUseID' in attachment &&
        attachment.toolUseID === currentToolUseID
      )
    })

    const customMessage = currentHooks.find(p => p.data.statusMessage)?.data
      .statusMessage

    if (customMessage) {
      return total === 1
        ? `${customMessage}…`
        : `${customMessage}… ${completedCount}/${total}`
    }

    const hookType =
      currentHooks[0]?.data.hookEvent === 'SubagentStop'
        ? 'subagent stop'
        : 'stop'

    const cmd = currentHooks[completedCount]?.data.command
    const label = cmd ? ` '${truncateToWidth(cmd, 40)}'` : ''
    return total === 1
      ? `running ${hookType} hook${label}`
      : `running ${hookType} hook${label}\u2026 ${completedCount}/${total}`
  }, [messages])

  return {
    streamMode,
    setStreamMode,
    streamModeRef,
    streamingToolUses,
    setStreamingToolUses,
    streamingThinking,
    setStreamingThinking,
    streamingText,
    setStreamingText,
    onStreamingText,
    getLatestStreamingText,
    visibleStreamingText,
    showStreamingText,
    responseLengthRef,
    setResponseLength,
    apiMetricsRef,
    onApiMetrics,
    spinnerMessage,
    setSpinnerMessage,
    spinnerColor,
    setSpinnerColor,
    spinnerShimmerColor,
    setSpinnerShimmerColor,
    compactingStartTime,
    setCompactingStartTime,
    hasInterruptibleToolInProgressRef,
    tipPickedThisTurnRef,
    resetStreamingState,
    stopHookSpinnerSuffix,
  }
}
