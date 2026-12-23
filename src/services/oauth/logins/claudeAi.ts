/**
 * The claude.ai (Anthropic) OAuth login.
 *
 * Tokens live directly in the provider's `auth.oauth` block in
 * modelSettings.json — the provider config IS the store, matching the
 * codex and antigravity logins. Kept cross-process-fresh by the
 * lockfile-guarded refresh in src/utils/auth.ts.
 */
import { CLAUDE_AI_LOGIN_SLOT } from '../../../constants/oauth.js'
import { getClaudeAIOAuthTokens } from '../../../utils/oauthTokenReader.js'
import { resetProviderRegistry } from '../../../utils/model/providerRegistry.js'
import { DEFAULT_ANTHROPIC_MODELS } from '../../../utils/model/providerPresets.js'
import {
  readModelSettingsFile,
  writeModelSettingsFile,
} from '../../../utils/settings/modelSettings.js'
import { logError } from '../../../utils/log.js'
import { isOAuthTokenExpired } from '../client.js'
import type { OAuthTokens } from '../types.js'
import type { ProviderOAuthBlock } from './types.js'

/** True when a usable claude.ai token exists in the provider config. */
export function claudeAiLoginLoggedIn(): boolean {
  const tokens = getClaudeAIOAuthTokens()
  if (!tokens?.accessToken) return false
  // A refresh token means the access token is recoverable on the request path.
  return !isOAuthTokenExpired(tokens.expiresAt ?? null) || !!tokens.refreshToken
}

export function claudeAiBlockLoggedIn(
  block: ProviderOAuthBlock | undefined,
): boolean {
  if (!block?.accessToken) return false
  return !isOAuthTokenExpired(block.expiresAt ?? null) || !!block.refreshToken
}

function readProvidersBlock(): Record<string, Record<string, unknown>> {
  const settings = readModelSettingsFile()
  return (
    (settings?.providers as
      | Record<string, Record<string, unknown>>
      | undefined) ?? {}
  )
}

function findClaudeAiLoginSlot(
  providers: Record<string, Record<string, unknown>>,
): string | null {
  if (
    (
      providers[CLAUDE_AI_LOGIN_SLOT]?.auth as
        | Record<string, unknown>
        | undefined
    )?.active === 'oauth'
  ) {
    return CLAUDE_AI_LOGIN_SLOT
  }
  for (const [name, provider] of Object.entries(providers)) {
    const auth = provider.auth as Record<string, unknown> | undefined
    if (provider.type === 'anthropic' && auth?.active === 'oauth') {
      return name
    }
  }
  return null
}

/**
 * Persist fresh or refreshed claude.ai tokens into the login-owned provider
 * slot in modelSettings.json. Creates the `claude-ai` slot with the default
 * Anthropic models when none exists; an existing oauth-active anthropic slot
 * is reused so re-login doesn't duplicate providers.
 */
export function saveClaudeAiOAuthToModelSettings(tokens: OAuthTokens): void {
  try {
    const providers = readProvidersBlock()
    const slot = findClaudeAiLoginSlot(providers) ?? CLAUDE_AI_LOGIN_SLOT
    const base = providers[slot] ?? {
      type: 'anthropic',
      cache: { type: 'explicit-breakpoint' },
      models: DEFAULT_ANTHROPIC_MODELS,
    }
    const block: ProviderOAuthBlock = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? undefined,
      expiresAt: tokens.expiresAt ?? undefined,
      ...(tokens.scopes?.length ? { scopes: tokens.scopes } : {}),
      ...(tokens.subscriptionType
        ? { subscriptionType: tokens.subscriptionType }
        : {}),
      ...(tokens.rateLimitTier ? { rateLimitTier: tokens.rateLimitTier } : {}),
    }
    writeModelSettingsFile({
      providers: {
        [slot]: {
          ...base,
          auth: { active: 'oauth', oauth: block },
        },
      },
    })
    resetProviderRegistry()
  } catch (e) {
    logError(e)
  }
}

/** @deprecated use saveClaudeAiOAuthToModelSettings */
export function mirrorClaudeAiOAuthToModelSettings(tokens: OAuthTokens): void {
  saveClaudeAiOAuthToModelSettings(tokens)
}
