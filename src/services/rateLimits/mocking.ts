import { DomainTransportError } from '../api/domain-errors.js'
import { applyMockHeaders, shouldProcessMockLimits } from './mockScenarios.js'

export function processRateLimitHeaders(
  headers: globalThis.Headers,
): globalThis.Headers {
  // Only apply mocks for Ant employees using /mock-limits command
  if (shouldProcessMockLimits()) {
    return applyMockHeaders(headers)
  }
  return headers
}

export function shouldProcessRateLimits(isSubscriber: boolean): boolean {
  return isSubscriber || shouldProcessMockLimits()
}

function createMockRateLimitError(
  message: string,
  headers?: Record<string, string>,
): DomainTransportError {
  const raw = { error: { type: 'rate_limit_error', message } }
  return new DomainTransportError({
    normalized: {
      kind: 'rate_limit',
      message,
      status: 429,
      providerType: 'anthropic',
      raw,
    },
    status: 429,
    headers,
    raw,
  })
}

export function isMockRateLimitError(error: { status?: number }): boolean {
  return shouldProcessMockLimits() && error.status === 429
}

export { shouldProcessMockLimits }
