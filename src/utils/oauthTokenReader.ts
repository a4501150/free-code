/**
 * OAuth token reader — leaf module.
 *
 * Reads the Claude AI OAuth tokens from the login-owned provider slot in
 * modelSettings.json (`providers.<slot>.auth.oauth`). Extracted from auth.ts
 * so the provider registry can depend on it without closing the
 * providerRegistry ↔ auth cycle.
 */

import memoize from 'lodash-es/memoize.js'
import {
  CLAUDE_AI_LOGIN_SLOT,
  CLAUDE_AI_OAUTH_SCOPES,
} from '../constants/oauth.js'
import type {
  OAuthTokens,
  RateLimitTier,
  SubscriptionType,
} from '../services/oauth/types.js'
import { isBareMode } from './envUtils.js'
import { logError } from './log.js'
import { readModelSettingsFile } from './settings/modelSettings.js'
import type { ProviderConfig, ProviderOAuthAuth } from './settings/types.js'

type SettingsWithProviders = {
  providers?: Record<string, Partial<ProviderConfig>>
}

function findClaudeAiOAuthBlock(): ProviderOAuthAuth | null {
  const providers = (readModelSettingsFile() as SettingsWithProviders | null)
    ?.providers
  if (!providers) return null

  const claudeAi = providers[CLAUDE_AI_LOGIN_SLOT]
  if (claudeAi?.auth?.active === 'oauth' && claudeAi.auth.oauth?.accessToken) {
    return claudeAi.auth.oauth
  }

  for (const provider of Object.values(providers)) {
    if (
      provider?.type === 'anthropic' &&
      provider.auth?.active === 'oauth' &&
      provider.auth.oauth?.accessToken
    ) {
      return provider.auth.oauth
    }
  }
  return null
}

export const getClaudeAIOAuthTokens = memoize((): OAuthTokens | null => {
  // --bare: API-key-only. No OAuth tokens or credentials file.
  if (isBareMode()) return null

  try {
    const oauth = findClaudeAiOAuthBlock()
    if (!oauth?.accessToken) {
      return null
    }
    return {
      accessToken: oauth.accessToken,
      refreshToken: oauth.refreshToken ?? null,
      expiresAt: oauth.expiresAt ?? null,
      scopes:
        oauth.scopes && oauth.scopes.length > 0
          ? oauth.scopes
          : [...CLAUDE_AI_OAUTH_SCOPES],
      subscriptionType:
        (oauth.subscriptionType as SubscriptionType | null | undefined) ?? null,
      rateLimitTier:
        (oauth.rateLimitTier as RateLimitTier | null | undefined) ?? null,
    }
  } catch (error) {
    logError(error)
    return null
  }
})
