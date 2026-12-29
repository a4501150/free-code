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
 * The redirect URI registered for the Codex OAuth app. The login flow never
 * listens on this port: the browser will fail to load the callback page and
 * the user pastes the URL from the address bar.
 */
export const CODEX_REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback'

export const CODEX_SCOPES =
  'openid profile email offline_access api.connectors.read api.connectors.invoke'

/** Client name the official Codex CLI reports in auth + API requests. */
export const CODEX_ORIGINATOR = 'codex_cli_rs'

/**
 * JWT claim namespace where OpenAI places the chatgpt_account_id.
 * The account ID is extracted from the access token JWT:
 *   payload["https://api.openai.com/auth"].chatgpt_account_id
 */
export const CODEX_JWT_AUTH_CLAIM = 'https://api.openai.com/auth'
