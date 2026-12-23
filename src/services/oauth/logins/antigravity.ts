/**
 * The Antigravity (Google Gemini Code Assist) OAuth login.
 *
 * Modeled on the codex login: tokens live directly in the provider's
 * `auth.oauth` block in modelSettings.json — the provider config IS the
 * store. The login chooses (or reuses) an antigravity-type provider slot
 * and keeps its token block fresh on demand via the refresh-token grant.
 *
 * Browser PKCE flow with a local callback server on port 51121 (Google's
 * registered Antigravity redirect URI). NOTE: port 51121 conflicts with a
 * simultaneously running llm-proxy antigravity login — the two login paths
 * are alternatives, not concurrent flows.
 */
import { createServer, type Server } from 'http'
import { logError } from '../../../utils/log.js'
import { openBrowser } from '../../../utils/browser.js'
import {
  getProviderRegistry,
  resetProviderRegistry,
} from '../../../utils/model/providerRegistry.js'
import { DEFAULT_ANTIGRAVITY_MODELS } from '../../../utils/model/providerPresets.js'
import {
  readModelSettingsFile,
  writeModelSettingsFile,
} from '../../../utils/settings/modelSettings.js'
import type { ProviderConfig } from '../../../utils/settings/types.js'
import { isOAuthTokenExpired } from '../client.js'
import {
  ANTIGRAVITY_AUTHORIZE_URL,
  ANTIGRAVITY_CALLBACK_PATH,
  ANTIGRAVITY_CALLBACK_PORT,
  ANTIGRAVITY_CLIENT_ID,
  ANTIGRAVITY_CLIENT_SECRET,
  ANTIGRAVITY_REDIRECT_URI,
  ANTIGRAVITY_SCOPES,
  ANTIGRAVITY_TOKEN_URL,
} from '../../../constants/antigravity-oauth.js'
import {
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
} from '../crypto.js'
import type { ProviderOAuthBlock } from './types.js'

/** Default provider slot the antigravity login writes when none is configured. */
export const ANTIGRAVITY_LOGIN_SLOT = 'antigravity'

export function isAntigravityProviderType(type: string): boolean {
  return type === 'antigravity'
}

export function antigravityBlockLoggedIn(
  block: ProviderOAuthBlock | undefined,
): boolean {
  if (!block?.accessToken) return false
  // A refresh token means the access token is recoverable on the request path.
  return !isOAuthTokenExpired(block.expiresAt ?? null) || !!block.refreshToken
}

function readProvidersBlock(): Record<string, Partial<ProviderConfig>> {
  const settings = readModelSettingsFile()
  return (
    (settings?.providers as
      | Record<string, Partial<ProviderConfig>>
      | undefined) ?? {}
  )
}

export interface AntigravityTokens {
  accessToken: string
  refreshToken: string
  expiresAt: number
  email?: string
}

function buildAntigravityAuthUrl(): {
  url: string
  verifier: string
  state: string
} {
  const verifier = generateCodeVerifier()
  const challenge = generateCodeChallenge(verifier)
  const state = generateState()

  const url = new URL(ANTIGRAVITY_AUTHORIZE_URL)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', ANTIGRAVITY_CLIENT_ID)
  url.searchParams.set('redirect_uri', ANTIGRAVITY_REDIRECT_URI)
  url.searchParams.set('scope', ANTIGRAVITY_SCOPES)
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', state)
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')

  return { url: url.toString(), verifier, state }
}

type TokenResult =
  | {
      type: 'success'
      access: string
      refresh?: string
      expires: number
      scope?: string
    }
  | { type: 'failed'; detail: string }

async function postToTokenUrl(body: URLSearchParams): Promise<TokenResult> {
  try {
    const response = await fetch(ANTIGRAVITY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    const raw = await response.text().catch(() => '')
    if (!response.ok) {
      return {
        type: 'failed',
        detail: `token endpoint responded ${response.status}: ${raw.slice(0, 200)}`,
      }
    }
    const json = JSON.parse(raw) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      scope?: string
    }
    if (!json.access_token || typeof json.expires_in !== 'number') {
      return {
        type: 'failed',
        detail: 'token response missing required fields',
      }
    }
    return {
      type: 'success',
      access: json.access_token,
      refresh: json.refresh_token,
      expires: Date.now() + json.expires_in * 1000,
      scope: json.scope,
    }
  } catch (err) {
    logError(err as Error)
    return { type: 'failed', detail: (err as Error).message }
  }
}

const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo'

/** Best-effort account email (drives the enterprise jetski fingerprint). */
async function fetchAccountEmail(
  accessToken: string,
): Promise<string | undefined> {
  try {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!res.ok) return undefined
    const json = (await res.json()) as { email?: string }
    return typeof json.email === 'string' ? json.email : undefined
  } catch {
    return undefined
  }
}

async function exchangeAntigravityCode(
  code: string,
  verifier: string,
): Promise<AntigravityTokens> {
  const result = await postToTokenUrl(
    new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: ANTIGRAVITY_CLIENT_ID,
      client_secret: ANTIGRAVITY_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      redirect_uri: ANTIGRAVITY_REDIRECT_URI,
    }),
  )
  if (result.type !== 'success' || !result.refresh) {
    throw new Error(
      `Antigravity token exchange failed${result.type === 'failed' ? `: ${result.detail}` : ' (no refresh token granted)'}. Please try again.`,
    )
  }
  return {
    accessToken: result.access,
    refreshToken: result.refresh,
    expiresAt: result.expires,
    email: await fetchAccountEmail(result.access),
  }
}

/** Refreshes an expired Antigravity access token. */
export async function refreshAntigravityToken(
  refreshToken: string,
): Promise<AntigravityTokens> {
  const result = await postToTokenUrl(
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: ANTIGRAVITY_CLIENT_ID,
      client_secret: ANTIGRAVITY_CLIENT_SECRET,
    }),
  )
  if (result.type !== 'success') {
    throw new Error(
      `Antigravity token refresh failed: ${result.type === 'failed' ? result.detail : 'unknown'}. Please re-login.`,
    )
  }
  return {
    accessToken: result.access,
    refreshToken: result.refresh ?? refreshToken,
    expiresAt: result.expires,
  }
}

type CallbackServer = {
  waitForCode: () => Promise<{ code: string } | null>
  cancelWait: () => void
  close: () => void
}

function startAntigravityCallbackServer(
  expectedState: string,
): Promise<CallbackServer> {
  return new Promise(resolve => {
    let settleWait: ((value: { code: string } | null) => void) | null = null
    let server: Server | null = null
    const waitPromise = new Promise<{ code: string } | null>(resolveWait => {
      settleWait = resolveWait
    })

    const doClose = () => {
      if (server) {
        server.removeAllListeners()
        server.close()
        server = null
      }
    }

    const localServer: CallbackServer = {
      waitForCode: () => waitPromise,
      cancelWait: () => {
        settleWait?.(null)
        settleWait = null
      },
      close: doClose,
    }

    const s = createServer((req, res) => {
      try {
        const url = new URL(req.url ?? '', 'http://localhost')
        if (url.pathname !== ANTIGRAVITY_CALLBACK_PATH) {
          res.writeHead(404)
          res.end('Not found')
          return
        }
        const stateParam = url.searchParams.get('state')
        if (stateParam !== expectedState) {
          res.writeHead(400)
          res.end('State mismatch')
          return
        }
        const code = url.searchParams.get('code')
        if (!code) {
          res.writeHead(400)
          res.end('Missing authorization code')
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(
          '<html><body><h2>✅ Antigravity authentication completed.</h2><p>You can close this window and return to your terminal.</p></body></html>',
        )
        settleWait?.({ code })
        settleWait = null
      } catch {
        res.writeHead(500)
        res.end('Internal error')
      }
    })

    server = s
    s.listen(ANTIGRAVITY_CALLBACK_PORT, '127.0.0.1', () => {
      resolve(localServer)
    }).on('error', () => {
      // Port 51121 is busy (e.g. an llm-proxy login is running) — resolve
      // with a server that always returns null so the user falls back to
      // manual paste.
      resolve({
        waitForCode: async () => null,
        cancelWait: () => {},
        close: () => {},
      })
    })
  })
}

/**
 * Parses a manually pasted callback input (the full redirect URL or a raw
 * authorization code).
 */
function parseAntigravityCallbackInput(
  input: string,
  expectedState: string,
): { code: string | undefined } {
  const value = input.trim()
  if (!value) return { code: undefined }

  try {
    const url = new URL(value)
    const urlState = url.searchParams.get('state')
    if (urlState && urlState !== expectedState) {
      throw new Error('State mismatch in pasted URL')
    }
    return { code: url.searchParams.get('code') ?? undefined }
  } catch (err) {
    if (err instanceof Error && err.message.includes('State mismatch'))
      throw err
    // Not a URL — treat as raw code
  }

  if (value.includes('code=')) {
    try {
      const url = new URL(`http://placeholder?${value}`)
      return { code: url.searchParams.get('code') ?? undefined }
    } catch {
      // fall through
    }
  }
  return { code: value || undefined }
}

/**
 * Runs the complete Antigravity OAuth 2.0 PKCE flow:
 * builds the authorization URL, starts the local callback server on port
 * 51121, opens the browser, waits for the callback (or manual paste), and
 * exchanges the code for tokens.
 */
export async function runAntigravityOAuthFlow(
  onUrlReady: (url: string) => Promise<void>,
  onManualInput?: () => Promise<string>,
): Promise<AntigravityTokens> {
  const { url, verifier, state } = buildAntigravityAuthUrl()
  const callbackServer = await startAntigravityCallbackServer(state)

  try {
    await onUrlReady(url)
    await openBrowser(url)

    let code: string | undefined

    if (onManualInput) {
      const manualPromise = onManualInput().then(input => {
        callbackServer.cancelWait()
        return input
      })

      const callbackResult = await callbackServer.waitForCode()
      if (callbackResult?.code) {
        code = callbackResult.code
      } else {
        const manualInput = await manualPromise
        code = parseAntigravityCallbackInput(manualInput, state).code
      }
    } else {
      const callbackResult = await callbackServer.waitForCode()
      code = callbackResult?.code
    }

    if (!code) {
      throw new Error(
        'No authorization code received from the Antigravity OAuth flow.',
      )
    }

    return await exchangeAntigravityCode(code, verifier)
  } finally {
    callbackServer.close()
  }
}

/**
 * Persist freshly-acquired Antigravity tokens. Reuses an existing oauth-active
 * antigravity-type provider (so re-login doesn't duplicate slots), otherwise
 * creates the `antigravity` slot with the preset model list.
 */
export function installAntigravityLoginTokens(tokens: AntigravityTokens): void {
  const providers = readProvidersBlock()
  const slot =
    Object.entries(providers).find(
      ([, p]) =>
        isAntigravityProviderType(p.type ?? '') && p.auth?.active === 'oauth',
    )?.[0] ?? ANTIGRAVITY_LOGIN_SLOT

  const base: Partial<ProviderConfig> = providers[slot] ?? {
    type: 'antigravity',
    // No baseUrl → direct-to-Google mode. For llm-proxy-managed auth point
    // baseUrl at the proxy's /antigravity mount with auth.active "bearer".
    cache: { type: 'automatic-prefix' },
    models: DEFAULT_ANTIGRAVITY_MODELS,
  }
  const block: ProviderOAuthBlock = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
    ...(tokens.email ? { email: tokens.email } : {}),
  }
  writeModelSettingsFile({
    providers: { [slot]: { ...base, auth: { active: 'oauth', oauth: block } } },
  })
  resetProviderRegistry()
}

/** Runs the browser PKCE flow and installs the resulting tokens. */
export function startAntigravityLogin(
  onUrlReady: (url: string) => Promise<void>,
  onManualInput?: () => Promise<string>,
): Promise<AntigravityTokens> {
  return runAntigravityOAuthFlow(onUrlReady, onManualInput).then(tokens => {
    installAntigravityLoginTokens(tokens)
    return tokens
  })
}

/**
 * Force-refreshes the given provider's oauth block with its refresh token
 * and writes the result back. Returns the new access token, or null when
 * the block isn't refreshable or the exchange failed.
 */
export async function refreshAntigravityLoginTokens(
  providerName: string,
  block: ProviderOAuthBlock,
): Promise<string | null> {
  if (!block.refreshToken) return null
  try {
    const refreshed = await refreshAntigravityToken(block.refreshToken)
    const provider = readProvidersBlock()[providerName]
    if (provider) {
      writeModelSettingsFile({
        providers: {
          [providerName]: {
            ...provider,
            auth: {
              active: 'oauth',
              oauth: {
                accessToken: refreshed.accessToken,
                refreshToken: refreshed.refreshToken,
                expiresAt: refreshed.expiresAt,
                ...(block.email ? { email: block.email } : {}),
              } satisfies ProviderOAuthBlock,
            },
          },
        },
      })
      resetProviderRegistry()
    }
    return refreshed.accessToken
  } catch (e) {
    logError(e)
    return null
  }
}

/** Registry slot name for a provider config, when it is registered. */
export function antigravityLoginSlotForConfig(
  config: ProviderConfig,
): string | null {
  for (const [name, candidate] of getProviderRegistry().getAllProviders()) {
    if (candidate === config) return name
  }
  return null
}

/**
 * Request-path freshness hook for adapters: returns the provider's oauth
 * block, force-refreshing (and rewriting modelSettings.json) first when the
 * access token is expired-or-nearly-expired and refreshable. Callers should
 * re-resolve through this on retry.
 */
export async function ensureAntigravityLoginFresh(
  config: ProviderConfig,
): Promise<ProviderOAuthBlock | null> {
  const block = config.auth?.active === 'oauth' ? config.auth.oauth : null
  if (!block?.accessToken) return null
  if (!isOAuthTokenExpired(block.expiresAt ?? null)) return block
  if (!block.refreshToken) {
    // Expired with no way to renew: surface through the normal auth-error path.
    return block
  }
  const slot = antigravityLoginSlotForConfig(config)
  if (!slot) return block
  const refreshed = await refreshAntigravityLoginTokens(slot, block)
  return refreshed
    ? {
        accessToken: refreshed,
        refreshToken: block.refreshToken,
        expiresAt: block.expiresAt,
        ...(block.email ? { email: block.email } : {}),
      }
    : block
}
