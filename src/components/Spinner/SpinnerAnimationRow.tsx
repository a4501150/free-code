import figures from 'figures'
import * as React from 'react'
import { useMemo, useRef } from 'react'
import { stringWidth } from '../../ink/stringWidth.js'
import { Box, Text, useAnimationFrame } from '../../ink.js'
import type { LocalAgentTaskState } from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import {
  formatDuration,
  formatNumber,
  formatSecondsShort,
  formatTokensPerSecond,
} from '../../utils/format.js'
import type { StreamApiMetrics } from '../../utils/messages.js'
import type { Theme } from '../../utils/theme.js'
import { Byline } from '../design-system/Byline.js'
import { GlimmerMessage } from './GlimmerMessage.js'
import { SpinnerGlyph } from './SpinnerGlyph.js'
import type { SpinnerMode } from './types.js'
import { useStalledAnimation } from './useStalledAnimation.js'
import { interpolateColor, toRGBColor } from './utils.js'

const SEP_WIDTH = stringWidth(' · ')
const THINKING_BARE_WIDTH = stringWidth('thinking')
const SHOW_TOKENS_AFTER_MS = 30_000

// Thinking shimmer constants. Previously lived in a separate ThinkingShimmerText
// component with its own useAnimationFrame(50) — inlined here to reuse our
// existing 50ms clock and eliminate the redundant subscriber.
const THINKING_INACTIVE = { r: 153, g: 153, b: 153 }
const THINKING_INACTIVE_SHIMMER = { r: 185, g: 185, b: 185 }
const THINKING_DELAY_MS = 3000
const THINKING_GLOW_PERIOD_S = 2

export type SpinnerAnimationRowProps = {
  // Animation inputs
  mode: SpinnerMode
  reducedMotion: boolean
  hasActiveTools: boolean
  responseLengthRef: React.RefObject<number>
  /** Per-request decode-window bounds published at message_start. */
  apiMetricsRef: React.RefObject<StreamApiMetrics>

  // Message (stable within a turn)
  message: string
  messageColor: keyof Theme
  shimmerColor: keyof Theme
  overrideColor?: keyof Theme | null

  // Timer refs (stable references)
  loadingStartTimeRef: React.RefObject<number>
  totalPausedMsRef: React.RefObject<number>
  pauseStartTimeRef: React.RefObject<number | null>

  // Display flags
  spinnerSuffix?: string | null
  verbose: boolean
  columns: number

  // Thinking (state owned by parent, mode-dependent)
  thinkingStatus: 'thinking' | number | null
  effortSuffix: string

  // Viewed local agent (coordinator panel subagent) — overrides leader timing/tokens
  viewedLocalAgent?: LocalAgentTaskState
  /** True while the row shows a compaction. The compact request does not
   *  publish per-request metrics, and the response-length channel restarts
   *  at 0 on compact start (the reset-on-zero branch below then holds a
   *  zero baseline). The flag only backstops the seq-change branch: compaction
   *  itself never advances seq, but a concurrent request could, and its
   *  stale baseline would suppress the compact's decode window. */
  compacting?: boolean
}

/**
 * The 50ms-animated portion of SpinnerWithVerb. Owns useAnimationFrame(50)
 * and all values derived from the animation clock (frame, glimmer, token
 * counter animation, elapsed-time, stalled intensity, thinking shimmer).
 *
 * The parent SpinnerWithVerb is freed from the 50ms render loop and only
 * re-renders when its props/app state change (~25x/turn instead of ~383x).
 * That keeps the outer Box shells, useAppState selectors, task filtering,
 * and tip/tree subtrees out of the hot animation path.
 */
export function SpinnerAnimationRow({
  mode,
  reducedMotion,
  hasActiveTools,
  responseLengthRef,
  apiMetricsRef,
  message,
  messageColor,
  shimmerColor,
  overrideColor,
  loadingStartTimeRef,
  totalPausedMsRef,
  pauseStartTimeRef,
  spinnerSuffix,
  verbose,
  columns,
  thinkingStatus,
  effortSuffix,
  viewedLocalAgent,
  compacting = false,
}: SpinnerAnimationRowProps): React.ReactNode {
  const [viewportRef, time] = useAnimationFrame(reducedMotion ? null : 50)

  // === Elapsed time (wall-clock, derived from refs each frame) ===
  const now = Date.now()
  const elapsedTimeMs =
    pauseStartTimeRef.current !== null
      ? pauseStartTimeRef.current -
        loadingStartTimeRef.current -
        totalPausedMsRef.current
      : now - loadingStartTimeRef.current - totalPausedMsRef.current

  // === Animation derivations from `time` ===
  const currentResponseLength = responseLengthRef.current

  // Suppress stall detection while viewing a local agent — responseLengthRef
  // and hasActiveTools both track main-session state. When viewing
  // another agent, they'd otherwise flag a false stall after 3s.
  const { isStalled, stalledIntensity } = useStalledAnimation(
    time,
    currentResponseLength,
    hasActiveTools || !!viewedLocalAgent,
    reducedMotion,
  )

  const frame = reducedMotion ? 0 : Math.floor(time / 120)

  const glimmerSpeed = mode === 'requesting' ? 50 : 200
  // message is stable within a turn; stringWidth is expensive enough (Bun native
  // call per code point) to memoize explicitly across the 50ms loop.
  const glimmerMessageWidth = useMemo(() => stringWidth(message), [message])
  const cycleLength = glimmerMessageWidth + 20
  const cyclePosition = Math.floor(time / glimmerSpeed)
  const glimmerIndex = reducedMotion
    ? -100
    : isStalled
      ? -100
      : mode === 'requesting'
        ? (cyclePosition % cycleLength) - 10
        : glimmerMessageWidth + 10 - (cyclePosition % cycleLength)

  const flashOpacity = reducedMotion
    ? 0
    : mode === 'tool-use'
      ? (Math.sin((time / 1000) * Math.PI) + 1) / 2
      : 0

  // === Token counter animation (smooth increment, driven by 50ms clock) ===
  const tokenCounterRef = useRef(currentResponseLength)
  if (reducedMotion) {
    tokenCounterRef.current = currentResponseLength
  } else {
    const gap = currentResponseLength - tokenCounterRef.current
    if (gap > 0) {
      let increment
      if (gap < 70) {
        increment = 3
      } else if (gap < 200) {
        increment = Math.max(8, Math.ceil(gap * 0.15))
      } else {
        increment = 50
      }
      tokenCounterRef.current = Math.min(
        tokenCounterRef.current + increment,
        currentResponseLength,
      )
    }
  }
  const displayedResponseLength = tokenCounterRef.current
  const isLocalAgentView = !!viewedLocalAgent

  // === Effective elapsed time ===
  // When viewing a local agent, derive elapsed from the agent's own startTime.
  const effectiveElapsedMs = viewedLocalAgent
    ? (viewedLocalAgent.endTime ?? now) -
      viewedLocalAgent.startTime -
      (viewedLocalAgent.totalPausedMs ?? 0)
    : elapsedTimeMs
  const timerText = formatDuration(effectiveElapsedMs)
  const timerWidth = stringWidth(timerText)

  // === Main-loop token count and rates ===
  // API stream metrics cover the main conversation's own requests only:
  // completed requests carry actual usage output tokens (or a streamed-char
  // estimate) and request wall time since message_start; non-API content
  // (subagents, hooks, compaction) never enters these rates.
  const metrics = apiMetricsRef.current
  const liveOutputTokens =
    metrics.outputTokens > 0
      ? metrics.outputTokens
      : Math.round(metrics.streamedChars / 4)
  const mainTurnTokens =
    metrics.doneDecodeTokens +
    (metrics.decodeStartedAt !== 0 ? liveOutputTokens : 0)
  const fallbackTokens = Math.round(displayedResponseLength / 4)
  const totalTokens = isLocalAgentView
    ? (viewedLocalAgent.progress?.tokenCount ?? 0)
    : compacting
      ? fallbackTokens
      : mainTurnTokens
  const tokenCount = formatNumber(totalTokens)

  const liveDecodeMs =
    metrics.decodeStartedAt !== 0
      ? Math.max(0, now - metrics.decodeStartedAt)
      : 0
  const decodeMs = metrics.doneDecodeMs + liveDecodeMs
  const decodeTokens =
    metrics.doneDecodeTokens +
    (metrics.decodeStartedAt !== 0 ? liveOutputTokens : 0)
  const decodeRateText =
    !isLocalAgentView && decodeMs >= 1000 && decodeTokens > 0
      ? formatTokensPerSecond((decodeTokens * 1000) / decodeMs, {
          compact: true,
        })
      : null
  const prefillMs = metrics.donePrefillMs + metrics.prefillMs
  const prefillTokens = metrics.donePrefillTokens + metrics.prefillTokens
  const prefillRateText =
    !isLocalAgentView && prefillMs > 0 && prefillTokens > 0
      ? formatTokensPerSecond((prefillTokens * 1000) / prefillMs, {
          compact: true,
        })
      : null
  const ratesText = [
    decodeRateText ? `decode ${decodeRateText}` : null,
    prefillRateText ? `prefill ${prefillRateText}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')

  const tokensLabel = `${tokenCount} out tokens${ratesText ? ` · ${ratesText}` : ''}`
  const tokensText = isLocalAgentView
    ? tokensLabel
    : `${figures.arrowDown} ${tokensLabel}`
  const tokensWidth = stringWidth(tokensText)

  // === Thinking text (may shrink to fit) ===
  let thinkingText =
    thinkingStatus === 'thinking'
      ? `thinking${effortSuffix}`
      : typeof thinkingStatus === 'number'
        ? `thought for ${formatSecondsShort(thinkingStatus)}`
        : null
  let thinkingWidthValue = thinkingText ? stringWidth(thinkingText) : 0

  // === Progressive width gating ===
  const messageWidth = glimmerMessageWidth + 2
  const sep = SEP_WIDTH

  const wantsThinking = thinkingStatus !== null
  const wantsTimerAndTokens =
    verbose ||
    isLocalAgentView ||
    // Compaction bypasses the long-turn threshold: the decode rate is
    // exactly the observability its row exists to give, and compacts
    // typically finish well before the threshold is reached.
    compacting ||
    effectiveElapsedMs > SHOW_TOKENS_AFTER_MS

  const availableSpace = columns - messageWidth - 5

  let showThinking = wantsThinking && availableSpace > thinkingWidthValue
  if (
    !showThinking &&
    wantsThinking &&
    thinkingStatus === 'thinking' &&
    effortSuffix
  ) {
    if (availableSpace > THINKING_BARE_WIDTH) {
      thinkingText = 'thinking'
      thinkingWidthValue = THINKING_BARE_WIDTH
      showThinking = true
    }
  }
  const usedAfterThinking = showThinking ? thinkingWidthValue + sep : 0

  const showTimer =
    wantsTimerAndTokens && availableSpace > usedAfterThinking + timerWidth
  const usedAfterTimer = usedAfterThinking + (showTimer ? timerWidth + sep : 0)

  const showTokens =
    wantsTimerAndTokens &&
    totalTokens > 0 &&
    availableSpace > usedAfterTimer + tokensWidth

  const thinkingOnly =
    showThinking &&
    thinkingStatus === 'thinking' &&
    !spinnerSuffix &&
    !showTimer &&
    !showTokens &&
    true

  const thinkingElapsedSec = (time - THINKING_DELAY_MS) / 1000
  const thinkingOpacity =
    time < THINKING_DELAY_MS
      ? 0
      : (Math.sin((thinkingElapsedSec * Math.PI * 2) / THINKING_GLOW_PERIOD_S) +
          1) /
        2
  const thinkingShimmerColor = toRGBColor(
    interpolateColor(
      THINKING_INACTIVE,
      THINKING_INACTIVE_SHIMMER,
      thinkingOpacity,
    ),
  )

  // === Build status parts ===
  const parts = [
    ...(spinnerSuffix
      ? [
          <Text dimColor key="suffix">
            {spinnerSuffix}
          </Text>,
        ]
      : []),
    ...(showTimer
      ? [
          <Text dimColor key="elapsedTime">
            {timerText}
          </Text>,
        ]
      : []),
    ...(showTokens
      ? [
          <Box flexDirection="row" key="tokens">
            {!isLocalAgentView && <SpinnerModeGlyph mode={mode} />}
            <Text dimColor>{tokensLabel}</Text>
          </Box>,
        ]
      : []),
    ...(showThinking && thinkingText
      ? [
          thinkingStatus === 'thinking' && !reducedMotion ? (
            <Text key="thinking" color={thinkingShimmerColor}>
              {thinkingOnly ? `(${thinkingText})` : thinkingText}
            </Text>
          ) : (
            <Text dimColor key="thinking">
              {thinkingText}
            </Text>
          ),
        ]
      : []),
  ]

  const status =
    parts.length > 0 ? (
      thinkingOnly ? (
        <Byline>{parts}</Byline>
      ) : (
        <>
          <Text dimColor>(</Text>
          <Byline>{parts}</Byline>
          <Text dimColor>)</Text>
        </>
      )
    ) : null

  return (
    <Box
      ref={viewportRef}
      flexDirection="row"
      flexWrap="wrap"
      marginTop={1}
      width="100%"
    >
      <SpinnerGlyph
        frame={frame}
        messageColor={messageColor}
        stalledIntensity={overrideColor ? 0 : stalledIntensity}
        reducedMotion={reducedMotion}
        time={time}
      />
      <GlimmerMessage
        message={message}
        mode={mode}
        messageColor={messageColor}
        glimmerIndex={glimmerIndex}
        flashOpacity={flashOpacity}
        shimmerColor={shimmerColor}
        stalledIntensity={overrideColor ? 0 : stalledIntensity}
      />
      {status}
    </Box>
  )
}

function SpinnerModeGlyph({ mode }: { mode: SpinnerMode }): React.ReactNode {
  switch (mode) {
    case 'tool-input':
    case 'tool-use':
    case 'responding':
    case 'thinking':
      return (
        <Box width={2}>
          <Text dimColor>{figures.arrowDown}</Text>
        </Box>
      )
    case 'requesting':
      return (
        <Box width={2}>
          <Text dimColor>{figures.arrowUp}</Text>
        </Box>
      )
  }
}
