/**
 * Antigravity (Gemini Code Assist / cloudcode-pa) auth resolution.
 *
 * Two modes:
 * - `bearer`: the token is meaningful to the proxy (llm-proxy manages
 *   Google-side auth and injects it upstream) — sent as-is.
 * - `oauth`: direct mode. Refresh-token grant against Google's token
 *   endpoint using the Antigravity IDE client pair, tokens read from the
 *   provider slot's `auth.oauth` block.
 *
 * Also mints downscoped `auth/aicode` tokens for the aicode endpoints
 * (direct mode only — in proxy mode llm-proxy mints them).
 */
import { logError } from '../../../utils/log.js'
import { memoizeWithTTLAsync } from '../../../utils/memoize.js'
import type { ProviderConfig } from '../../../utils/settings/types.js'
import { isOAuthTokenExpired } from '../../../services/oauth/client.js'
import { ensureAntigravityLoginFresh } from '../../../services/oauth/logins/antigravity.js'
import {
  ANTIGRAVITY_CLIENT_ID,
  ANTIGRAVITY_CLIENT_SECRET,
  ANTIGRAVITY_TOKEN_URL,
} from '../../../constants/antigravity-oauth.js'
import { DomainConnectionError } from '../domain-errors.js'
import { resolveBearerToken } from './authResolution.js'

export interface AntigravityAuthResult {
  token: string
  /** Account email when known — drives the enterprise jetski fingerprint. */
  email?: string
}

const REFRESH_CACHE_TTL_MS = 5 * 60_000

interface OAuthTokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  error?: string
  error_description?: string
}

async function refreshAccessToken(
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number } | null> {
  try {
    const res = await fetch(ANTIGRAVITY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: ANTIGRAVITY_CLIENT_ID,
        client_secret: ANTIGRAVITY_CLIENT_SECRET,
      }),
    })
    if (!res.ok) {
      logError(
        new Error(
          `[antigravity-auth] token refresh failed ${res.status}: ${await res.text().catch(() => '')}`,
        ),
      )
      return null
    }
    const data = (await res.json()) as OAuthTokenResponse
    if (!data.access_token) return null
    return {
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    }
  } catch (err) {
    logError(err)
    return null
  }
}

// Cached with inflight dedup so an expired config token doesn't hit the
// token endpoint on every request while the config object stays static.
const refreshConfigToken = memoizeWithTTLAsync(
  refreshAccessToken,
  REFRESH_CACHE_TTL_MS,
)

/**
 * Resolve the access token for the Antigravity channel according to the
 * provider's configured auth method. Returns null when the configured
 * method yields no usable credentials.
 */
export async function resolveAntigravityAccessToken(
  config: ProviderConfig,
): Promise<AntigravityAuthResult | null> {
  const auth = config.auth

  switch (auth?.active) {
    case 'bearer': {
      const token = resolveBearerToken(auth)
      return token ? { token } : null
    }

    case 'oauth': {
      // Antigravity-login token block with request-path refresh: expired
      // tokens are renewed (and rewritten into modelSettings.json) before
      // the header is built.
      const block = await ensureAntigravityLoginFresh(config)
      if (!block?.accessToken) return null
      if (block.refreshToken && isOAuthTokenExpired(block.expiresAt ?? null)) {
        // Slot not registered (hand-written config): in-memory refresh only.
        const refreshed = await refreshConfigToken(block.refreshToken)
        if (refreshed) {
          return {
            token: refreshed.accessToken,
            ...(block.email ? { email: block.email } : {}),
          }
        }
        logError(
          new Error(
            'Antigravity OAuth refresh failed; falling back to the configured (possibly expired) access token',
          ),
        )
      }
      return {
        token: block.accessToken,
        ...(block.email ? { email: block.email } : {}),
      }
    }

    default:
      return null
  }
}

export const ANTIGRAVITY_AUTH_METHODS_HINT =
  'set auth.active to "bearer" (proxy-managed, e.g. llm-proxy) or "oauth" (Antigravity Google login)'

export async function requireAntigravityAccessToken(
  config: ProviderConfig,
): Promise<AntigravityAuthResult> {
  const result = await resolveAntigravityAccessToken(config)
  if (!result) {
    throw new DomainConnectionError({
      normalized: {
        kind: 'auth',
        message: `No Antigravity credentials resolved (${ANTIGRAVITY_AUTH_METHODS_HINT})`,
        providerType: 'antigravity',
        raw: null,
      },
      cause: new Error('Failed to resolve Antigravity auth'),
    })
  }
  return result
}

// ── Project discovery ────────────────────────────────────────────────────────

// ── Aicode downscoped token (direct mode) ────────────────────────────────────
