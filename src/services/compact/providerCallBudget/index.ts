import { getSessionId } from '../../../bootstrap/state.js'
import type {
  ProviderAdapter,
  ResolvedProviderTarget,
} from '../../api/adapter.js'
import type { DomainMessageRequest } from '../../api/domain-transport.js'
import { isValidProviderCap } from './budget.js'
import { recordProviderCall } from './store.js'

export {
  cleanupProviderCallBudget,
  getProviderCallCount,
  getProviderCallCountPath,
  resetProviderCallBudgetCacheForTests,
} from './store.js'
export {
  countAssistantTurns,
  getModelMaxAgentTurn,
  isValidProviderCap,
  shouldCompactForProviderTurnBudget,
} from './budget.js'

function providerDeclaresTurnCap(provider: ResolvedProviderTarget): boolean {
  return (provider.config.models ?? []).some(model =>
    isValidProviderCap(model.maxAgentTurn),
  )
}

function noteProviderAdapterCall(
  provider: ResolvedProviderTarget,
  request: DomainMessageRequest,
): void {
  if (!providerDeclaresTurnCap(provider)) return
  const cacheKey = request.cacheKey ?? getSessionId()
  recordProviderCall(provider.providerName, cacheKey)
}

/**
 * Wrap an adapter so every attempt (initial request, withRetry retry,
 * mid-stream retry, non-streaming fallback, and forked/side query) increments
 * the provider-session call counter before the transport is invoked.
 */
export function wrapAdapterForCallBudget(
  adapter: ProviderAdapter,
): ProviderAdapter {
  return {
    ...adapter,
    createStream(provider, request, signal, fetchOverride, onActivity) {
      noteProviderAdapterCall(provider, request)
      return adapter.createStream(
        provider,
        request,
        signal,
        fetchOverride,
        onActivity,
      )
    },
    createMessage(provider, request, signal, fetchOverride) {
      noteProviderAdapterCall(provider, request)
      return adapter.createMessage(provider, request, signal, fetchOverride)
    },
  }
}
