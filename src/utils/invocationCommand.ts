import { basename, isAbsolute, relative } from 'path'
import { quote } from './bash/shellQuote.js'
import { isInBundledMode } from './bundledMode.js'

export type InvocationProbe = {
  argv0: string
  argv: string[]
  execPath: string
  bundled: boolean
  cwd: string
}

/**
 * Command to re-invoke this CLI the same way it was started, for hints shown
 * after exit (`Resume this session with: <command> --resume <id>`).
 *
 * Compiled binaries carry the invoked name in `process.argv0`, which preserves
 * `./cli-dev`, PATH aliases and symlinks; `process.execPath` resolves all of
 * those. Script mode (`bun run ...`) starts with argv0 = bun, so rebuild the
 * command from the entry script path instead.
 */
export function formatInvocationCommand({
  argv0,
  argv,
  execPath,
  bundled,
  cwd,
}: InvocationProbe): string {
  const invoked = argv0.trim()
  if (bundled) {
    const name = invoked && basename(invoked) !== 'bun' ? invoked : execPath
    return quote([name || 'claude'])
  }
  if (invoked && basename(invoked).startsWith('bun')) {
    const script = argv[1]
    if (script) {
      const rel = relative(cwd, script)
      const display =
        rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : script
      return `${quote([invoked])} run ${quote([display])}`
    }
  }
  return invoked ? quote([invoked]) : 'claude'
}

export function getInvocationCommand(): string {
  return formatInvocationCommand({
    argv0: process.argv0 ?? '',
    argv: process.argv,
    execPath: process.execPath,
    bundled: isInBundledMode(),
    cwd: process.cwd(),
  })
}
