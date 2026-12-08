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
  ANTIGRAVITY_AICODE_SCOPE,
  ANTIGRAVITY_CLIENT_ID,
  ANTIGRAVITY_CLIENT_SECRET,
  ANTIGRAVITY_DAILY_HOST,
  ANTIGRAVITY_TOKEN_URL,
  ANTIGRAVITY_API_VERSION,
  antigravityUserAgent,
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

export interface AntigravityProjectInfo {
  cloudaicompanionProject?: string
  currentTier?: string
  paidTier?: string
  region?: string
}

/**
 * Project/tier discovery via loadCodeAssist on the daily host. The returned
 * `cloudaicompanionProject.id` is required by the v1internal envelope's
 * `project` field.
 */
export async function discoverAntigravityProject(
  accessToken: string,
  fetchOverride?: typeof globalThis.fetch,
): Promise<AntigravityProjectInfo> {
  const fetch = fetchOverride ?? globalThis.fetch
  const response = await fetch(
    `${ANTIGRAVITY_DAILY_HOST}/${ANTIGRAVITY_API_VERSION}:loadCodeAssist`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': antigravityUserAgent(),
      },
      body: JSON.stringify({
        metadata: { ideType: 'ANTIGRAVITY' },
        mode: 'FULL_ELIGIBILITY_CHECK',
      }),
    },
  )
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(
      `loadCodeAssist returned status ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
    )
  }
  const data = (await response.json()) as {
    cloudaicompanionProject?: { id?: string } | string
    currentTier?: { id?: string }
    paidTier?: { id?: string }
    region?: string
  }
  const project =
    typeof data.cloudaicompanionProject === 'string'
      ? data.cloudaicompanionProject
      : data.cloudaicompanionProject?.id
  return {
    cloudaicompanionProject: project,
    currentTier: data.currentTier?.id,
    paidTier: data.paidTier?.id,
    region: data.region,
  }
}

// ── Aicode downscoped token (direct mode) ────────────────────────────────────

const AICODE_TTL_CAP_MS = 24 * 60 * 60 * 1000
const AICODE_COOLDOWN_MS = 60 * 60 * 1000
const AICODE_EXPIRY_BUFFER_MS = 60_000

let aicodeInFlight: Promise<string> | null = null
let aicodeCached: { token: string; expiresAt: number } | null = null
let aicodeCooldownUntil = 0

export class AntigravityAICodeNotEntitledError extends Error {
  constructor(detail: string) {
    super(`Antigravity account not entitled to auth/aicode: ${detail}`)
    this.name = 'AntigravityAICodeNotEntitledError'
  }
}

/**
 * Mint (or return the cached) downscoped auth/aicode token. Direct mode
 * only — in proxy mode llm-proxy mints it and the passthrough injects it.
 * `forceRefresh` bypasses the cache but never the entitlement cooldown.
 */
export async function resolveAICodeToken(
  config: ProviderConfig,
  opts?: { forceRefresh?: boolean; fetchOverride?: typeof globalThis.fetch },
): Promise<string> {
  if (aicodeCooldownUntil > Date.now()) {
    throw new AntigravityAICodeNotEntitledError(
      `in cooldown until ${new Date(aicodeCooldownUntil).toISOString()}`,
    )
  }
  if (
    !opts?.forceRefresh &&
    aicodeCached &&
    aicodeCached.expiresAt > Date.now() + AICODE_EXPIRY_BUFFER_MS
  ) {
    return aicodeCached.token
  }
  if (aicodeInFlight) return aicodeInFlight

  const block = config.auth?.active === 'oauth' ? config.auth.oauth : null
  if (!block?.refreshToken) {
    throw new AntigravityAICodeNotEntitledError(
      'no antigravity OAuth refresh token',
    )
  }

  aicodeInFlight = (async () => {
    const fetch = opts?.fetchOverride ?? globalThis.fetch
    let res: Response
    try {
      res = await fetch(ANTIGRAVITY_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: block.refreshToken!,
          client_id: ANTIGRAVITY_CLIENT_ID,
          client_secret: ANTIGRAVITY_CLIENT_SECRET,
          scope: ANTIGRAVITY_AICODE_SCOPE,
        }),
      })
    } catch (err) {
      // Network failure — no cooldown, retryable
      aicodeInFlight = null
      throw new Error(
        `aicode token exchange request failed: ${(err as Error).message}`,
      )
    }

    const raw = await res.text().catch(() => '')
    let grant: OAuthTokenResponse = {}
    try {
      grant = JSON.parse(raw) as OAuthTokenResponse
    } catch {
      // Non-JSON error body
    }

    const reject = (reason: string): never => {
      aicodeCooldownUntil = Date.now() + AICODE_COOLDOWN_MS
      logError(new Error(`[antigravity-auth] aicode token rejected: ${reason}`))
      throw new AntigravityAICodeNotEntitledError(reason)
    }

    if (!res.ok || grant.error !== undefined) {
      const reason = grant.error
        ? String(grant.error_description ?? grant.error)
        : `status ${res.status}: ${raw.slice(0, 200)}`
      reject(reason)
    }
    if (typeof grant.access_token !== 'string' || !grant.access_token) {
      reject('exchange returned no access token')
    }
    if (grant.scope !== ANTIGRAVITY_AICODE_SCOPE) {
      reject(
        `exchange did not grant the exact ${ANTIGRAVITY_AICODE_SCOPE} scope (got ${JSON.stringify(grant.scope)})`,
      )
    }
    const expiresIn =
      typeof grant.expires_in === 'number' ? grant.expires_in : 0
    if (expiresIn <= 0) {
      reject('exchange returned no usable lifetime')
    }

    aicodeCached = {
      token: grant.access_token!,
      expiresAt: Date.now() + Math.min(expiresIn * 1000, AICODE_TTL_CAP_MS),
    }
    return aicodeCached.token
  })()

  try {
    return await aicodeInFlight
  } finally {
    aicodeInFlight = null
  }
}

/** Test hook: reset the aicode token cache and cooldown. */
export function resetAICodeTokenState(): void {
  aicodeCached = null
  aicodeCooldownUntil = 0
  aicodeInFlight = null
}
