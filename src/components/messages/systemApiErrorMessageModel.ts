import { formatAPIError } from 'src/services/api/errorUtils.js'
import { formatTimeoutSettingsHint } from 'src/services/api/requestTimeout.js'
import type { DomainApiError } from 'src/types/domain.js'
import type { SystemAPIErrorMessage } from 'src/types/message.js'

export const MAX_API_ERROR_CHARS = 1000

// Preserves the original build-mode constant: early retries are hidden.
const IS_EXTERNAL_BUILD = 'external' === 'external'

export function isEarlyRetryHidden(retryAttempt: number): boolean {
  return IS_EXTERNAL_BUILD && retryAttempt < 4
}

export function getApiTimeoutHint(
  error?: Pick<DomainApiError, 'message' | 'timeout'>,
): string | null {
  if (!error) return null
  if (error.timeout === undefined && !/timed out/i.test(error.message)) {
    return null
  }
  return ` · ${formatTimeoutSettingsHint(error.timeout, error.message)}`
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
