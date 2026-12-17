import { setClipboard } from '../../ink/termio/osc.js'
import { OAuthService } from '../../services/oauth/index.js'
import { saveOAuthTokensIfNeeded } from '../../utils/auth.js'
import { logError } from '../../utils/log.js'

export function createGitHubOAuthService(): OAuthService {
  return new OAuthService()
}

export function submitGitHubActionsOAuthCode(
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

export type GitHubActionsOAuthOutcome =
  | { kind: 'success'; accessToken: string }
  | { kind: 'error'; message: string }

export async function startGitHubActionsOAuth({
  oauthService,
  onAuthorizationUrl,
  onProcessing,
}: {
  oauthService: OAuthService
  onAuthorizationUrl: (url: string) => Promise<void>
  onProcessing: () => void
}): Promise<GitHubActionsOAuthOutcome> {
  try {
    const result = await oauthService.startOAuthFlow(onAuthorizationUrl, {
      loginWithClaudeAi: true, // Always use Claude AI for subscription tokens
      inferenceOnly: true,
      expiresIn: 365 * 24 * 60 * 60, // 1 year
    })

    onProcessing()

    // OAuthFlowStep creates inference-only tokens for GitHub Actions, not a
    // replacement login. Use saveOAuthTokensIfNeeded directly to avoid
    // performLogout which would destroy the user's existing auth session.
    saveOAuthTokensIfNeeded(result)

    return { kind: 'success', accessToken: result.accessToken }
  } catch (err) {
    const errorMessage = (err as Error).message
    logError(err)
    return { kind: 'error', message: errorMessage }
  }
}

export async function copyGitHubActionsOAuthUrl(url: string): Promise<void> {
  const raw = await setClipboard(url)
  if (raw) process.stdout.write(raw)
}
