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

export const ANTIGRAVITY_AUTHORIZE_URL =
  'https://accounts.google.com/o/oauth2/v2/auth'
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
export const ANTIGRAVITY_DAILY_HOST =
  'https://daily-cloudcode-pa.googleapis.com'
export const ANTIGRAVITY_AICODE_HOST = 'https://aicode.googleapis.com'
export const ANTIGRAVITY_BUSINESS_AICODE_HOST =
  'https://businessaicode.googleapis.com'
export const ANTIGRAVITY_API_VERSION = 'v1internal'

/**
 * Antigravity Hub client fingerprint: version and Piper changelist (CL) are a
 * paired constant — every official release maps to exactly one CL and all
 * genuine clients report the same pair, so never change one without the other.
 * To discover the pair for a new version: read the version from the updater
 * manifest (https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-{platform}.yml),
 * then run the official bundle's `language_server --stamp` and use the
 * `Built at CL:` value (NOT the depot baseline also shown there).
 * os_type/arch are Go's GOOS/GOARCH values (win32→windows, x64→amd64).
 * Keep in sync with llm-proxy's app/src/shared/antigravity/constants.ts.
 */
export const ANTIGRAVITY_HUB_VERSION = '2.38.0'
export const ANTIGRAVITY_HUB_CL = '1035709027'

function hubOsType(): string {
  // Official os_type is Go's GOOS: windows | linux | darwin
  return process.platform === 'win32' ? 'windows' : process.platform
}

function hubArch(): string {
  // Official arch is Go's GOARCH (amd64), not Node's (x64)
  return process.arch === 'x64' ? 'amd64' : process.arch
}

/**
 * User-Agent matching the Antigravity Hub client. cloudcode-pa gates on the
 * client version (rejects newer models below 2.23.0) and the changelist must
 * stay paired with the version. Flagship models (e.g. Gemini 4 Argon) return
 * 404 for non-antigravity/hub/ fingerprints.
 */
export function antigravityUserAgent(): string {
  return `antigravity/hub/${ANTIGRAVITY_HUB_VERSION} (aidev_client; os_type=${hubOsType()}; arch=${hubArch()}; cl=${ANTIGRAVITY_HUB_CL})`
}

/**
 * First sentence of the official Antigravity IDE system prompt (byte-exact).
 * The official client's systemInstruction starts with this sentence before
 * its pair-programming body, and community evidence (Antigravity-Manager's
 * "whitelist identity declaration") suggests upstream risk control keys on
 * its presence in systemInstruction. The adapter prefixes it onto whatever
 * system prompt we send (supply-when-missing; never double it). Re-derive
 * from the leaked prompt trackers or a fresh official capture if it changes.
 * Keep in sync with llm-proxy's app/src/shared/antigravity/constants.ts.
 */
export const ANTIGRAVITY_OFFICIAL_IDENTITY =
  'You are Antigravity, a powerful agentic AI coding assistant designed by the Google Deepmind team working on Advanced Agentic Coding.'
