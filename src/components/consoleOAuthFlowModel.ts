import { installOAuthTokens } from '../cli/handlers/auth.js'
import { setClipboard } from '../ink/termio/osc.js'
import { getSSLErrorHint } from '../services/api/errorUtils.js'
import { sendNotification } from '../services/notifier.js'
import { OAuthService } from '../services/oauth/index.js'
import { getOauthAccountInfo } from '../utils/auth.js'
import { logError } from '../utils/log.js'

export function createConsoleOAuthService(): OAuthService {
  return new OAuthService()
}

export function submitConsoleOAuthManualCode(
  oauthService: OAuthService,
  value: string,
): { ok: true } | { ok: false; message: string } {
  try {
    // Expecting format "authorizationCode#state" from the authorization callback URL
    const [authorizationCode, state] = value.split('#')

    if (!authorizationCode || !state) {
      return {
        ok: false,
        message: 'Invalid code. Please make sure the full code was copied',
      }
    }

    oauthService.handleManualAuthCodeInput({
      authorizationCode,
      state,
    })
    return { ok: true }
  } catch (err: unknown) {
    logError(err)
    return { ok: false, message: (err as Error).message }
  }
}

export type ConsoleOAuthStartOutcome =
  | { kind: 'success'; token?: string }
  | { kind: 'error'; message: string; retryState: 'idle' | 'ready_to_start' }

export async function startConsoleOAuth({
  oauthService,
  loginWithClaudeAi,
  mode,
  onAuthorizationUrl,
  terminal,
}: {
  oauthService: OAuthService
  loginWithClaudeAi: boolean
  mode: 'login' | 'setup-token'
  onAuthorizationUrl: (url: string) => void
  terminal: Parameters<typeof sendNotification>[1]
}): Promise<ConsoleOAuthStartOutcome> {
  try {
    const result = await oauthService.startOAuthFlow(
      async url => {
        onAuthorizationUrl(url)
      },
      {
        loginWithClaudeAi,
        inferenceOnly: mode === 'setup-token',
        expiresIn: mode === 'setup-token' ? 365 * 24 * 60 * 60 : undefined, // 1 year for setup-token
      },
    )

    if (mode === 'setup-token') {
      // For setup-token mode, return the OAuth access token directly (it can be used as an API key)
      // Don't save to keychain - the token is displayed for manual use with CLAUDE_CODE_OAUTH_TOKEN
      return { kind: 'success', token: result.accessToken }
    }

    await installOAuthTokens(result)
    void sendNotification(
      {
        message: 'Claude Code login successful',
        notificationType: 'auth_success',
      },
      terminal,
    )
    return { kind: 'success' }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    const sslHint = getSSLErrorHint(err)
    return {
      kind: 'error',
      message: sslHint ?? errorMessage,
      retryState: mode === 'setup-token' ? 'ready_to_start' : 'idle',
    }
  }
}

export async function copyConsoleOAuthUrl(url: string): Promise<void> {
  const raw = await setClipboard(url)
  if (raw) process.stdout.write(raw)
}

export function getConsoleOAuthAccountEmail(): string | undefined {
  return getOauthAccountInfo()?.emailAddress
}
