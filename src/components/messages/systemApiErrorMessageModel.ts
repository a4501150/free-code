import { formatAPIError } from 'src/services/api/errorUtils.js'
import type { SystemAPIErrorMessage } from 'src/types/message.js'

export const MAX_API_ERROR_CHARS = 1000

// Preserves the original build-mode constant: early retries are hidden.
const IS_EXTERNAL_BUILD = 'external' === 'external'

export function isEarlyRetryHidden(retryAttempt: number): boolean {
  return IS_EXTERNAL_BUILD && retryAttempt < 4
}

export function getApiTimeoutEnvHint(): string | null {
  const value = process.env.API_TIMEOUT_MS
  return value ? ` · API_TIMEOUT_MS=${value}ms, try increasing it` : null
}

export function formatApiErrorMessageForDisplay(
  error: SystemAPIErrorMessage['error'],
  verbose: boolean,
): { text: string; truncated: boolean } {
  const formatted = formatAPIError(error)
  const truncated = !verbose && formatted.length > MAX_API_ERROR_CHARS
  return {
    text: truncated ? formatted.slice(0, MAX_API_ERROR_CHARS) + '…' : formatted,
    truncated,
  }
}
