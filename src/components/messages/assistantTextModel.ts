import { ERROR_MESSAGE_USER_ABORT } from 'src/services/compact/compact.js'
import {
  API_ERROR_MESSAGE_PREFIX,
  API_TIMEOUT_ERROR_MESSAGE,
  CREDIT_BALANCE_TOO_LOW_ERROR_MESSAGE,
  CUSTOM_OFF_SWITCH_MESSAGE,
  INVALID_API_KEY_ERROR_MESSAGE,
  INVALID_API_KEY_ERROR_MESSAGE_EXTERNAL,
  ORG_DISABLED_ERROR_MESSAGE_ENV_KEY,
  ORG_DISABLED_ERROR_MESSAGE_ENV_KEY_WITH_OAUTH,
  PROMPT_TOO_LONG_ERROR_MESSAGE,
  startsWithApiErrorPrefix,
  TOKEN_REVOKED_ERROR_MESSAGE,
} from 'src/services/api/errors.js'
import { formatTimeoutSettingsHint } from 'src/services/api/requestTimeout.js'
import type { DomainTimeoutInfo } from '../../types/domain.js'
import { isRateLimitErrorMessage } from 'src/services/rateLimits/messages.js'
import {
  isEmptyMessageText,
  NO_RESPONSE_REQUESTED,
} from 'src/utils/messages.js'
import { getModelOrNull, renderModelName } from 'src/utils/model/model.js'

const MAX_API_ERROR_CHARS = 1000

export type AssistantTextModel =
  | { kind: 'empty' }
  | { kind: 'rate-limit' }
  | { kind: 'user-abort' }
  | { kind: 'custom-off-switch'; defaultModelName: string }
  | { kind: 'api-error'; text: string; truncated: boolean }
  | { kind: 'error-text'; text: string; height?: 1 }
  | { kind: 'markdown' }

export function classifyAssistantText(
  text: string,
  verbose: boolean,
  timeout?: DomainTimeoutInfo,
  errorDetails?: string,
): AssistantTextModel {
  if (isEmptyMessageText(text)) {
    return { kind: 'empty' }
  }

  // Use the exported function to avoid fragile string coupling
  if (isRateLimitErrorMessage(text)) {
    return { kind: 'rate-limit' }
  }

  // Local JSX commands don't need a response, but we still want Free Code to see them
  // Tool results render their own interrupt messages
  switch (text) {
    case NO_RESPONSE_REQUESTED:
      return { kind: 'empty' }

    case PROMPT_TOO_LONG_ERROR_MESSAGE:
      return {
        kind: 'error-text',
        text: 'Context limit reached · /compact or /clear to continue',
        height: 1,
      }

    case CREDIT_BALANCE_TOO_LOW_ERROR_MESSAGE:
      return {
        kind: 'error-text',
        text: 'Credit balance too low · Add funds: https://platform.claude.com/settings/billing',
        height: 1,
      }

    case INVALID_API_KEY_ERROR_MESSAGE:
      return { kind: 'error-text', text: INVALID_API_KEY_ERROR_MESSAGE }

    case INVALID_API_KEY_ERROR_MESSAGE_EXTERNAL:
      return {
        kind: 'error-text',
        text: INVALID_API_KEY_ERROR_MESSAGE_EXTERNAL,
        height: 1,
      }

    case ORG_DISABLED_ERROR_MESSAGE_ENV_KEY:
    case ORG_DISABLED_ERROR_MESSAGE_ENV_KEY_WITH_OAUTH:
      return { kind: 'error-text', text }

    case TOKEN_REVOKED_ERROR_MESSAGE:
      return {
        kind: 'error-text',
        text: TOKEN_REVOKED_ERROR_MESSAGE,
        height: 1,
      }

    case API_TIMEOUT_ERROR_MESSAGE:
      return {
        kind: 'error-text',
        text: `${API_TIMEOUT_ERROR_MESSAGE} (${formatTimeoutSettingsHint(timeout, errorDetails)})`,
        height: 1,
      }

    case CUSTOM_OFF_SWITCH_MESSAGE: {
      const defaultModel = getModelOrNull('model')
      return {
        kind: 'custom-off-switch',
        defaultModelName: defaultModel
          ? renderModelName(defaultModel)
          : 'the configured model',
      }
    }

    // Surfaced by getAssistantMessageFromError's generic branch when the
    // provider SDK itself aborts (its abort error message composes to this
    // exact string); our own DomainUserAbortError never reaches here —
    // claude.ts swallows it and query.ts yields the interruption user turn
    // ("Interrupted by user"), which is why this row renders as that same
    // marker rather than raw error text. Moving the producer to a user turn
    // would require classifying SDK aborts at every yield site.
    case ERROR_MESSAGE_USER_ABORT:
      return { kind: 'user-abort' }
  }

  if (startsWithApiErrorPrefix(text)) {
    const truncated = !verbose && text.length > MAX_API_ERROR_CHARS
    const displayText =
      text === API_ERROR_MESSAGE_PREFIX
        ? `${API_ERROR_MESSAGE_PREFIX}: Please wait a moment and try again.`
        : truncated
          ? text.slice(0, MAX_API_ERROR_CHARS) + '…'
          : text
    return { kind: 'api-error', text: displayText, truncated }
  }

  return { kind: 'markdown' }
}
