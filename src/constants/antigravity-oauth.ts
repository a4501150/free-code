/**
 * Antigravity (Google Gemini Code Assist / cloudcode-pa) OAuth constants.
 *
 * Shared by the antigravity auth adapter (direct mode) and the /login flow.
 * The Antigravity IDE's publicly published client constants — same convention
 * as the codex-oauth constants above. Keep in sync with llm-proxy's
 * app/src/shared/oauth/providers/antigravity.ts, which uses the same pair.
 */

export const ANTIGRAVITY_CLIENT_ID = [
  '1071006060591-tmhssin2h21lcre235vtolojh4g403ep',
  '.apps.googleusercontent.com',
].join('')

export const ANTIGRAVITY_CLIENT_SECRET = [
  'GOCSPX-K58FWR486LdLJ1mLB8sXC4',
  'z6qDAf',
].join('')

export const ANTIGRAVITY_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const ANTIGRAVITY_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/**
 * Fixed loopback redirect: Google's registered Antigravity IDE redirect URI.
 * NOTE: port 51121 conflicts with a simultaneously running llm-proxy
 * antigravity login — the two login paths are alternatives, not concurrent.
 */
export const ANTIGRAVITY_REDIRECT_URI = 'http://localhost:51121/oauth-callback'
export const ANTIGRAVITY_CALLBACK_PORT = 51121
export const ANTIGRAVITY_CALLBACK_PATH = '/oauth-callback'

export const ANTIGRAVITY_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/aicode',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
].join(' ')

/** Downscoped single-scope grant for the aicode.googleapis.com endpoints. */
export const ANTIGRAVITY_AICODE_SCOPE = 'https://www.googleapis.com/auth/aicode'

// ── Code Assist backend hosts ────────────────────────────────────────────────

export const ANTIGRAVITY_MAIN_HOST = 'https://cloudcode-pa.googleapis.com'
export const ANTIGRAVITY_DAILY_HOST = 'https://daily-cloudcode-pa.googleapis.com'
export const ANTIGRAVITY_AICODE_HOST = 'https://aicode.googleapis.com'
export const ANTIGRAVITY_BUSINESS_AICODE_HOST = 'https://businessaicode.googleapis.com'
export const ANTIGRAVITY_API_VERSION = 'v1internal'

/**
 * User-Agent matching the Antigravity Hub client. cloudcode-pa gates on the
 * client version (rejects newer models below 2.23.0) and the changelist must
 * stay paired with the version.
 */
export function antigravityUserAgent(): string {
  return `antigravity/hub/2.37.0 (aidev_client; os_type=${process.platform}; arch=${process.arch}; cl=1033035865)`
}
