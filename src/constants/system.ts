// Critical system constants extracted to break circular dependencies

import { logForDebugging } from '../utils/debug.js'
import { getWorkload } from '../utils/workloadContext.js'

const DEFAULT_PREFIX = `You are Claude Code, Anthropic's official CLI for Claude.`

const CLI_SYSPROMPT_PREFIX_VALUES = [DEFAULT_PREFIX] as const

export type CLISyspromptPrefix = (typeof CLI_SYSPROMPT_PREFIX_VALUES)[number]

/**
 * All possible CLI sysprompt prefix values, used by splitSysPromptPrefix
 * to identify prefix blocks by content rather than position.
 */
export const CLI_SYSPROMPT_PREFIXES: ReadonlySet<string> = new Set(
  CLI_SYSPROMPT_PREFIX_VALUES,
)

export function getCLISyspromptPrefix(): CLISyspromptPrefix {
  return DEFAULT_PREFIX
}

/**
 * The caller gates on isAnthropicType() — this function always returns the block.
 * The `cch=00000` placeholder is replaced with a computed xxHash64-based
 * integrity hash by the fetch wrapper in the Anthropic adapter; the server
 * verifies this token to gate features like fast mode.
 */
export function getAttributionHeader(fingerprint: string): string {
  const version = `${MACRO.VERSION}.${fingerprint}`
  const entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT ?? 'unknown'

  const cch = ' cch=00000;'
  // cc_workload: turn-scoped hint so the API can route e.g. cron-initiated
  // requests to a lower QoS pool. Absent = interactive default. Safe re:
  // fingerprint and cch attestation (placeholder overwritten in serialized
  // body bytes after this string is built). Server header parsing tolerates
  // unknown extra fields so old API deploys silently ignore this.
  const workload = getWorkload()
  const workloadPair = workload ? ` cc_workload=${workload};` : ''
  const header = `x-anthropic-billing-header: cc_version=${version}; cc_entrypoint=${entrypoint};${cch}${workloadPair}`

  logForDebugging(`attribution header ${header}`)
  return header
}
