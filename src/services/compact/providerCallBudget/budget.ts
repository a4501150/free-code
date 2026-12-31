import type { Message } from '../../../types/message.js'
import type { ConversationIdentity } from '../../../utils/conversationIdentity.js'
import { logForDebugging } from '../../../utils/debug.js'
import { getProviderRegistry } from '../../../utils/model/providerRegistry.js'
import { SYNTHETIC_MODEL } from '../../../utils/messages.js'
import { ensureProviderCallCountAtLeast } from './store.js'

export function isValidProviderCap(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 2
}

/**
 * Provider conversation cap from
 * `providers.<name>.models[].maxAgentTurn` in modelSettings.json.
 * Undefined when unset or unusable — a cap below 2 leaves no room for the
 * compaction request that must run before the limit.
 */
export function getModelMaxAgentTurn(model: string): number | undefined {
  const resolved = getProviderRegistry().getProviderForModel(model)
  const value = resolved?.model.maxAgentTurn
  return isValidProviderCap(value) ? value : undefined
}

function isSyntheticApiErrorMessage(message: Message): boolean {
  return (
    message.type === 'assistant' &&
    message.isApiErrorMessage === true &&
    message.message.model === SYNTHETIC_MODEL
  )
}

/**
 * Number of assistant model turns in the active conversation. One turn per
 * assistant response: thinking, text and tool_use blocks logged from the same
 * response share a message id and count once. Virtual and synthetic API-error
 * messages never reach the wire, so they are excluded.
 */
export function countAssistantTurns(messages: Message[]): number {
  const ids = new Set<string>()
  let idless = 0
  for (const message of messages) {
    if (message.type !== 'assistant') continue
    if (message.isVirtual || isSyntheticApiErrorMessage(message)) continue
    const id = message.message.id
    if (id) {
      ids.add(id)
    } else {
      idless++
    }
  }
  return ids.size + idless
}

/**
 * `maxAgentTurn` is the provider's per-session cap. Providers meter either
 * assistant turns in the conversation or API-call attempts (including
 * retries/forks); both are measured against the same cap and whichever
 * reaches it first triggers compaction one step early.
 */
export function shouldCompactForProviderTurnBudget({
  messages,
  model,
  identity,
}: {
  messages: Message[]
  model: string
  identity: ConversationIdentity
}): boolean {
  const resolved = getProviderRegistry().getProviderForModel(model)
  if (!resolved) return false
  const maxAgentTurn = isValidProviderCap(resolved.model.maxAgentTurn)
    ? resolved.model.maxAgentTurn
    : undefined
  if (maxAgentTurn === undefined) return false

  // Forked agents inherit the parent's provider cache key so their calls count
  // against the parent session, but only the session owner may trigger a
  // compaction/handover from inside the loop.
  if (identity.cacheKey !== String(identity.conversationId)) return false

  const assistantTurns = countAssistantTurns(messages)
  const callCount = ensureProviderCallCountAtLeast(
    resolved.providerName,
    identity.cacheKey,
    assistantTurns,
  )
  const effectiveTurns = Math.max(assistantTurns, callCount)
  if (effectiveTurns >= maxAgentTurn - 1) {
    logForDebugging(
      `autocompact: provider turn budget reached metric=${
        callCount > assistantTurns ? 'api_calls' : 'assistant_turns'
      } assistantTurns=${assistantTurns} apiCalls=${callCount} maxAgentTurn=${maxAgentTurn}` +
        ' — compacting before provider limit',
    )
    return true
  }

  return false
}
