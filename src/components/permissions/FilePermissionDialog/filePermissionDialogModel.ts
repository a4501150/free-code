import { relative } from 'path'
import { getCwd } from '../../../utils/cwd.js'
import {
  getFsImplementation,
  safeResolvePath,
} from '../../../utils/fsOperations.js'
import { expandPath } from '../../../utils/path.js'

export function resolveSymlinkTarget(
  path: string | null,
  operationType: string,
): string | null {
  if (!path || operationType === 'read') {
    return null
  }
  const expandedPath = expandPath(path)
  const fs = getFsImplementation()
  const { resolvedPath, isSymlink } = safeResolvePath(fs, expandedPath)
  if (isSymlink) {
    return resolvedPath
  }
  return null
}

export function isSymlinkOutsideCwd(symlinkTarget: string): boolean {
  return relative(getCwd(), symlinkTarget).startsWith('..')
}
