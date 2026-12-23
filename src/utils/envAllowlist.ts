/**
 * Canonical inventory of ANTHROPIC_* environment variables the process is
 * allowed to read (tests/unit/envAllowlist.test.ts enforces that every
 * `process.env.CLAUDE_*` / `process.env.ANTHROPIC_*` read site in src/
 * names a variable listed here, and that no CLAUDE_* env var is read).
 *
 * All Free Code configuration lives in config files (freecode.json /
 * modelSettings.json / .credentials.json) or CLI flags. The only remaining
 * env reads are the standard Anthropic SDK/provider auth and transport
 * variables.
 */

/** Credential acquisition — standard Anthropic provider env vars. */
export const AUTH_ENV_VARS = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_UNIX_SOCKET',
])

/** Spawn-time transport override (standard provider env var). */
export const PROCESS_MECHANICS_ENV_VARS = new Set(['ANTHROPIC_BASE_URL'])

/** No CLAUDE_* debug/operator switches remain. */
export const DEBUG_OPS_ENV_VARS = new Set<string>()

export const ALLOWED_ENV_VAR_GROUPS = {
  AUTH: AUTH_ENV_VARS,
  PROCESS_MECHANICS: PROCESS_MECHANICS_ENV_VARS,
  DEBUG_OPS: DEBUG_OPS_ENV_VARS,
} as const

/** Every CLAUDE_ or ANTHROPIC_ prefixed name our code may read from process.env. */
export const ALLOWED_ENV_VARS: ReadonlySet<string> = new Set(
  Object.values(ALLOWED_ENV_VAR_GROUPS).flatMap(group => [...group]),
)
