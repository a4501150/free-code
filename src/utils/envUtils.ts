import memoize from 'lodash-es/memoize.js'
import { homedir } from 'os'
import { join } from 'path'
import { eagerParseCliFlag } from './cliArgs.js'

let configDirOverride: string | null = eagerParseCliFlag('--config-dir') ?? null

/**
 * Set the config home override (used by the --config-dir flag and tests).
 * Pass null to restore the default ~/.freecode home.
 */
export function setConfigDirOverride(dir: string | null): void {
  configDirOverride = dir ? dir.normalize('NFC') : null
}

export function getConfigDirOverride(): string | null {
  return configDirOverride
}

/** CLI args that propagate the config home override to child processes. */
export function getConfigDirArgs(): string[] {
  return configDirOverride ? ['--config-dir', configDirOverride] : []
}

// Memoized: 150+ callers, many on hot paths. Keyed off the override so a
// setter call (tests) or early CLI parse yields a fresh value without
// explicit cache.clear.
export const getClaudeConfigHomeDir = memoize(
  (): string => {
    return (configDirOverride ?? join(homedir(), '.freecode')).normalize('NFC')
  },
  () => configDirOverride ?? '',
)

/**
 * User-friendly display path for the global config directory.
 * Returns `~/.freecode` when the default is used, or the raw
 * --config-dir value when overridden.
 * Use this in prompt text, UI labels, and schema descriptions so the
 * displayed path stays correct under flag overrides.
 */
export function globalConfigDir(): string {
  const raw = getClaudeConfigHomeDir()
  const home = homedir().normalize('NFC')
  return raw.startsWith(home) ? '~' + raw.slice(home.length) : raw
}

export function globalConfigFile(): string {
  return `${globalConfigDir()}/freecode.json`
}

/**
 * Check if NODE_OPTIONS contains a specific flag.
 * Splits on whitespace and checks for exact match to avoid false positives.
 */
export function hasNodeOption(flag: string): boolean {
  const nodeOptions = process.env.NODE_OPTIONS
  if (!nodeOptions) {
    return false
  }
  return nodeOptions.split(/\s+/).includes(flag)
}

export function isEnvTruthy(envVar: string | boolean | undefined): boolean {
  if (!envVar) return false
  if (typeof envVar === 'boolean') return envVar
  const normalizedValue = envVar.toLowerCase().trim()
  return ['1', 'true', 'yes', 'on'].includes(normalizedValue)
}

export function isEnvDefinedFalsy(
  envVar: string | boolean | undefined,
): boolean {
  if (envVar === undefined) return false
  if (typeof envVar === 'boolean') return !envVar
  if (!envVar) return false
  const normalizedValue = envVar.toLowerCase().trim()
  return ['0', 'false', 'no', 'off'].includes(normalizedValue)
}

/**
 * --bare — skip hooks, plugin sync, skill dir-walk, attribution, background
 * prefetches, and ALL keychain/credential reads. Auth is strictly
 * ANTHROPIC_API_KEY env or apiKeyHelper from --settings.
 * Explicit CLI flags (--plugin-dir, --add-dir, --mcp-config) still honored.
 * ~30 gates across the codebase.
 *
 * Reads argv directly because several gates run before main.tsx's action
 * handler runs — notably startKeychainPrefetch() at main.tsx top-level.
 */
export function isBareMode(): boolean {
  return process.argv.includes('--bare')
}

/**
 * True when a debug flag is present in argv. Kept dependency-free so
 * launch-time profilers can inspect it at module load without importing
 * the settings stack.
 */
export function hasDebugCliFlag(argv: string[] = process.argv): boolean {
  for (const arg of argv) {
    if (
      arg === '-d' ||
      arg === '-D' ||
      arg === '--debug' ||
      arg === '--debug-to-stderr' ||
      arg === '--debug-file' ||
      arg.startsWith('--debug=') ||
      arg.startsWith('--debug-file=')
    ) {
      return true
    }
  }
  return false
}

/** Parses strings in KEY=VALUE format into a key-value object. */
export function parseEnvVars(
  rawEnvArgs: string[] | undefined,
): Record<string, string> {
  const parsedEnv: Record<string, string> = {}

  if (rawEnvArgs) {
    for (const envStr of rawEnvArgs) {
      const [key, ...valueParts] = envStr.split('=')
      if (!key || valueParts.length === 0) {
        throw new Error(
          `Invalid environment variable format: ${envStr}, environment variables should be added as: -e KEY1=value1 -e KEY2=value2`,
        )
      }
      parsedEnv[key] = valueParts.join('=')
    }
  }
  return parsedEnv
}

/** Matches the Anthropic Bedrock SDK's region behavior. */
export function getAWSRegion(): string {
  return process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1'
}
