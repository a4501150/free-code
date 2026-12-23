import { homedir } from 'os'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'path'
import { getCwd } from './cwd.js'
import {
  getFsImplementation,
  resolveDeepestExistingAncestorSync,
} from './fsOperations.js'
import { getPlatform } from './platform.js'
import { posixPathToWindowsPath } from './windowsPaths.js'

/**
 * Expands tilde notation to an absolute path. On Windows, POSIX-style paths
 * (e.g. `/c/Users/...`) are converted to Windows format; the result is always
 * in the native format for the current platform.
 */
export function expandPath(path: string, baseDir?: string): string {
  const actualBaseDir = baseDir ?? getCwd() ?? getFsImplementation().cwd()

  if (typeof path !== 'string') {
    throw new TypeError(`Path must be a string, received ${typeof path}`)
  }

  if (typeof actualBaseDir !== 'string') {
    throw new TypeError(
      `Base directory must be a string, received ${typeof actualBaseDir}`,
    )
  }

  if (path.includes('\0') || actualBaseDir.includes('\0')) {
    throw new Error('Path contains null bytes')
  }

  const trimmedPath = path.trim()
  if (!trimmedPath) {
    return normalize(actualBaseDir).normalize('NFC')
  }

  if (trimmedPath === '~') {
    return homedir().normalize('NFC')
  }

  if (trimmedPath.startsWith('~/')) {
    return join(homedir(), trimmedPath.slice(2)).normalize('NFC')
  }

  let processedPath = trimmedPath
  if (getPlatform() === 'windows' && trimmedPath.match(/^\/[a-z]\//i)) {
    try {
      processedPath = posixPathToWindowsPath(trimmedPath)
    } catch {
      processedPath = trimmedPath
    }
  }

  if (isAbsolute(processedPath)) {
    return normalize(processedPath).normalize('NFC')
  }

  return resolve(actualBaseDir, processedPath).normalize('NFC')
}

/** The path itself when it's an existing directory; otherwise the parent directory. */
export function getDirectoryForPath(path: string): string {
  const absolutePath = expandPath(path)
  // SECURITY: Skip filesystem operations for UNC paths to prevent NTLM credential leaks.
  if (absolutePath.startsWith('\\\\') || absolutePath.startsWith('//')) {
    return dirname(absolutePath)
  }
  try {
    const stats = getFsImplementation().statSync(absolutePath)
    if (stats.isDirectory()) {
      return absolutePath
    }
  } catch {
    // Path doesn't exist or can't be accessed
  }
  return dirname(absolutePath)
}

export function containsPathTraversal(path: string): boolean {
  return /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)
}

// Re-export from the shared zero-dep source.
export { sanitizePath } from './sessionStoragePortable.js'

/**
 * Normalizes a path for use as a JSON config key (the trust-key space).
 * On Windows, paths can have inconsistent separators (C:\path vs C:/path)
 * depending on whether they come from git, Node.js APIs, or user input.
 * This normalizes to forward slashes for consistent JSON serialization.
 *
 * It also resolves symlinks: the OS reports a process cwd fully resolved
 * (macOS /var → /private/var, symlinked homes), so a writer that persists a
 * key from an env/CLI path and a reader that derives it from process.cwd()
 * otherwise disagree on the SAME directory and the reader silently loses the
 * entry (e.g. a gateway child losing its persisted trust record).
 * Best-effort: for a path that does not exist (yet), the deepest existing
 * ancestor is resolved; when no existing ancestor is under a symlink, or
 * resolution fails, the normalized logical path is kept.
 */
export function normalizePathForConfigKey(path: string): string {
  const normalized = normalize(path)
  const resolved = resolveDeepestExistingAncestorSync(
    getFsImplementation(),
    normalized,
  )
  // Safe on Windows: forward slashes work in paths for most operations.
  return (resolved ?? normalized).replace(/\\/g, '/')
}
