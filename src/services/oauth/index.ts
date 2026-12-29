import { openBrowser } from '../../utils/browser.js'
import * as client from './client.js'
import * as crypto from './crypto.js'
import type {
  OAuthProfileResponse,
  OAuthTokenExchangeResponse,
  OAuthTokens,
  RateLimitTier,
  SubscriptionType,
} from './types.js'

/**
 * OAuth service that handles the OAuth 2.0 authorization code flow with PKCE.
 *
 * Always uses the manual redirect URI: the caller opens the authorization URL,
 * completes login in the browser, and pastes the resulting code (or redirect
 * URL) back via {@link handleManualAuthCodeInput}. No localhost listener is
 * started.
 */
export class OAuthService {
  private codeVerifier: string
  private manualAuthCodeResolver: ((authorizationCode: string) => void) | null =
    null

  constructor() {
    this.codeVerifier = crypto.generateCodeVerifier()
  }

  async startOAuthFlow(
    authURLHandler: (url: string, automaticUrl?: string) => Promise<void>,
    options?: {
      loginWithClaudeAi?: boolean
      inferenceOnly?: boolean
      expiresIn?: number
      orgUUID?: string
      loginHint?: string
      loginMethod?: string
      /**
       * Don't call openBrowser(). Caller takes the URL via authURLHandler and
       * decides how/where to open it. Used by the SDK control protocol
       * (claude_authenticate) where the SDK client owns the user's display,
       * not this process.
       */
      skipBrowserOpen?: boolean
    },
  ): Promise<OAuthTokens> {
    const codeChallenge = crypto.generateCodeChallenge(this.codeVerifier)
    const state = crypto.generateState()

    const opts = {
      codeChallenge,
      state,
      port: 0,
      loginWithClaudeAi: options?.loginWithClaudeAi,
      inferenceOnly: options?.inferenceOnly,
      orgUUID: options?.orgUUID,
      loginHint: options?.loginHint,
      loginMethod: options?.loginMethod,
    }
    const manualFlowUrl = client.buildAuthUrl({ ...opts, isManual: true })

    const authorizationCode = await this.waitForAuthorizationCode(async () => {
      await authURLHandler(manualFlowUrl)
      if (!options?.skipBrowserOpen) {
        await openBrowser(manualFlowUrl)
      }
    })

    const tokenResponse = await client.exchangeCodeForTokens(
      authorizationCode,
      state,
      this.codeVerifier,
      0,
      true,
      options?.expiresIn,
    )

    // Fetch profile info (subscription type and rate limit tier) for the
    // returned OAuthTokens. Logout and account storage are handled by the
    // caller (installOAuthTokens in auth.ts).
    const profileInfo = await client.fetchProfileInfo(
      tokenResponse.access_token,
    )

    return this.formatTokens(
      tokenResponse,
      profileInfo.subscriptionType,
      profileInfo.rateLimitTier,
      profileInfo.rawProfile,
    )
  }

  private async waitForAuthorizationCode(
    onReady: () => Promise<void>,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      this.manualAuthCodeResolver = resolve
      void onReady().catch(error => {
        this.manualAuthCodeResolver = null
        reject(error)
      })
    })
  }

  handleManualAuthCodeInput(params: {
    authorizationCode: string
    state: string
  }): void {
    if (this.manualAuthCodeResolver) {
      this.manualAuthCodeResolver(params.authorizationCode)
      this.manualAuthCodeResolver = null
    }
  }

  private formatTokens(
    response: OAuthTokenExchangeResponse,
    subscriptionType: SubscriptionType | null,
    rateLimitTier: RateLimitTier | null,
    profile?: OAuthProfileResponse,
  ): OAuthTokens {
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token ?? null,
      expiresAt: Date.now() + response.expires_in * 1000,
      scopes: client.parseScopes(response.scope),
      subscriptionType,
      rateLimitTier,
      profile,
      tokenAccount: response.account
        ? {
            uuid: response.account.uuid,
            emailAddress: response.account.email_address,
            organizationUuid: response.organization?.uuid,
          }
        : undefined,
    }
  }

  cleanup(): void {
    this.manualAuthCodeResolver = null
  }
}
