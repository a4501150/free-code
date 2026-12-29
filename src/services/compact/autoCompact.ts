import type { QuerySource } from '../../constants/querySource.js'
import type { ToolUseContext } from '../../Tool.js'
import type { Message } from '../../types/message.js'
import { logForDebugging } from '../../utils/debug.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import { hasExactErrorMessage } from '../../utils/errors.js'
import type { CacheSafeParams } from '../../utils/forkedAgent.js'
import { logError } from '../../utils/log.js'
import { tokenCountWithEstimation } from '../../utils/tokens.js'
import { ERROR_MESSAGE_USER_ABORT, type RecompactionInfo } from './compact.js'
import { type HandoverResult, performSessionHandover } from './handover.js'
import {
  getAutoCompactThresholdForContextWindow,
  isAutoCompactEnabled,
} from './autoCompactConfig.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import { getConfiguredContextWindowSize } from './contextWindowSize.js'
import { getModelMaxAgentTurn } from '../../utils/context.js'
import { countAssistantTurns } from '../../utils/messages.js'

export { isAutoCompactEnabled } from './autoCompactConfig.js'
export { getConfiguredContextWindowSize }

export type AutoCompactTrackingState = {
  compacted: boolean
  turnCounter: number
  turnId: string
  // Consecutive autocompact failures. Reset on success.
  // Used as a circuit breaker to stop retrying when the context is
  // irrecoverably over the limit (e.g., prompt_too_long).
  consecutiveFailures?: number
}

export const WARNING_THRESHOLD_BUFFER_TOKENS = 20_000
export const ERROR_THRESHOLD_BUFFER_TOKENS = 20_000
export const MANUAL_COMPACT_BUFFER_TOKENS = 3_000

// Stop trying autocompact after this many consecutive failures.
// BQ 2026-03-10: 1,279 sessions had 50+ consecutive failures (up to 3,272)
// in a single session, wasting ~250K API calls/day globally.
const MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES = 3

export function getAutoCompactThreshold(model: string): number {
  return getAutoCompactThresholdForContextWindow(
    getConfiguredContextWindowSize(model),
  )
}

export function calculateTokenWarningState(
  tokenUsage: number,
  model: string,
): {
  percentLeft: number
  isAboveWarningThreshold: boolean
  isAboveErrorThreshold: boolean
  isAboveAutoCompactThreshold: boolean
  isAtBlockingLimit: boolean
} {
  const autoCompactEnabled = isAutoCompactEnabled()
  const autoCompactThreshold = getAutoCompactThreshold(model)
  const threshold = autoCompactEnabled
    ? autoCompactThreshold
    : getConfiguredContextWindowSize(model)

  const percentLeft = Math.max(
    0,
    threshold > 0
      ? Math.round(((threshold - tokenUsage) / threshold) * 100)
      : 0,
  )

  const warningThreshold = threshold - WARNING_THRESHOLD_BUFFER_TOKENS
  const errorThreshold = threshold - ERROR_THRESHOLD_BUFFER_TOKENS

  const isAboveWarningThreshold = tokenUsage >= warningThreshold
  const isAboveErrorThreshold = tokenUsage >= errorThreshold

  const isAboveAutoCompactThreshold =
    autoCompactEnabled && tokenUsage >= autoCompactThreshold

  const actualContextWindow = getConfiguredContextWindowSize(model)

  const override = getInitialSettings().blockingLimitOverride
  const blockingLimit =
    typeof override === 'number' && override > 0
      ? override
      : actualContextWindow

  const isAtBlockingLimit = tokenUsage >= blockingLimit

  return {
    percentLeft,
    isAboveWarningThreshold,
    isAboveErrorThreshold,
    isAboveAutoCompactThreshold,
    isAtBlockingLimit,
  }
}

export async function shouldAutoCompact(
  messages: Message[],
  model: string,
  querySource?: QuerySource,
): Promise<boolean> {
  // Recursion guard. compact is a forked agent that would deadlock.
  if (querySource === 'compact') {
    return false
  }
  if (!isAutoCompactEnabled()) {
    return false
  }

  // Provider turn caps count assistant replies in the request payload (tool
  // calls included). Compact one turn early so the compaction request itself
  // still fits under the cap.
  const maxAgentTurn = getModelMaxAgentTurn(model)
  if (maxAgentTurn !== undefined) {
    const assistantTurns = countAssistantTurns(messages)
    if (assistantTurns >= maxAgentTurn - 1) {
      logForDebugging(
        `autocompact: turns=${assistantTurns} maxAgentTurn=${maxAgentTurn} — compacting before provider turn limit`,
      )
      return true
    }
  }

  const tokenCount = tokenCountWithEstimation(messages)
  const threshold = getAutoCompactThreshold(model)
  const contextWindow = getConfiguredContextWindowSize(model)

  logForDebugging(
    `autocompact: tokens=${tokenCount} threshold=${threshold} contextWindow=${contextWindow}`,
  )

  const { isAboveAutoCompactThreshold } = calculateTokenWarningState(
    tokenCount,
    model,
  )

  return isAboveAutoCompactThreshold
}

export async function autoCompactIfNeeded(
  messages: Message[],
  toolUseContext: ToolUseContext,
  cacheSafeParams: CacheSafeParams,
  querySource?: QuerySource,
  tracking?: AutoCompactTrackingState,
): Promise<{
  wasCompacted: boolean
  handover?: HandoverResult
  consecutiveFailures?: number
}> {
  if (isEnvTruthy(process.env.DISABLE_COMPACT)) {
    return { wasCompacted: false }
  }

  // Circuit breaker: stop retrying after N consecutive failures.
  // Without this, sessions where context is irrecoverably over the limit
  // hammer the API with doomed compaction attempts on every turn.
  if (
    tracking?.consecutiveFailures !== undefined &&
    tracking.consecutiveFailures >= MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES
  ) {
    return { wasCompacted: false }
  }

  const model = toolUseContext.options.mainLoopModel
  const shouldCompact = await shouldAutoCompact(messages, model, querySource)

  if (!shouldCompact) {
    return { wasCompacted: false }
  }

  const recompactionInfo: RecompactionInfo = {
    isRecompactionInChain: tracking?.compacted === true,
    turnsSincePreviousCompact: tracking?.turnCounter ?? -1,
    previousCompactTurnId: tracking?.turnId,
    autoCompactThreshold: getAutoCompactThreshold(model),
    querySource,
  }

  try {
    const handover = await performSessionHandover({
      messages,
      context: toolUseContext,
      cacheSafeParams,
      trigger: 'auto',
      suppressFollowUpQuestions: true,
      recompactionInfo,
    })

    return {
      wasCompacted: true,
      handover,
      consecutiveFailures: 0,
    }
  } catch (error) {
    if (!hasExactErrorMessage(error, ERROR_MESSAGE_USER_ABORT)) {
      logError(error)
    }
    // Increment consecutive failure count for circuit breaker.
    // The caller threads this through autoCompactTracking so the
    // next query loop iteration can skip futile retry attempts.
    const prevFailures = tracking?.consecutiveFailures ?? 0
    const nextFailures = prevFailures + 1
    if (nextFailures >= MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES) {
      logForDebugging(
        `autocompact: circuit breaker tripped after ${nextFailures} consecutive failures — skipping future attempts this session`,
        { level: 'warn' },
      )
    }
    return { wasCompacted: false, consecutiveFailures: nextFailures }
  }
}
