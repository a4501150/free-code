/**
 * OpenAI Codex OAuth constants.
 *
 * The Codex OAuth flow uses OpenAI's own auth server at auth.openai.com
 * and is completely separate from Anthropic's OAuth flow.
 */

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'

export const CODEX_AUTHORIZE_URL = 'https://auth.openai.com/oauth/authorize'

export const CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token'

/**
 * The redirect URI registered for the Codex OAuth app.
 * OpenAI requires a fixed port (1455) — unlike Anthropic which uses OS-assigned ports.
 */
export const CODEX_REDIRECT_URI = 'http://localhost:1455/auth/callback'

export const CODEX_SCOPES = 'openid profile email offline_access'

/**
 * JWT claim namespace where OpenAI places the chatgpt_account_id.
 * The account ID is extracted from the access token JWT:
 *   payload["https://api.openai.com/auth"].chatgpt_account_id
 */
export const CODEX_JWT_AUTH_CLAIM = 'https://api.openai.com/auth'
