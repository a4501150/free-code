import memoize from 'lodash-es/memoize.js'
import { which } from '../which.js'

// Resolves via `which` without executing: avoids running arbitrary code from
// untrusted PATH directories.
async function isCommandAvailable(command: string): Promise<boolean> {
  try {
    return !!(await which(command))
  } catch {
    return false
  }
}

// PATH check only, no exec: on macOS the /usr/bin/git xcrun shim passes even
// without Xcode CLT installed — callers hitting `xcrun: error:` at exec time
// must call markGitUnavailable().
export const checkGitAvailable = memoize(async (): Promise<boolean> => {
  return isCommandAvailable('git')
})

// Call when git exists on PATH but cannot run (macOS xcrun shim:
// `xcrun: error: invalid active developer path`), so downstream guards skip
// cleanly. lodash memoize uses a no-arg cache key of undefined.
export function markGitUnavailable(): void {
  checkGitAvailable.cache?.set?.(undefined, Promise.resolve(false))
}
