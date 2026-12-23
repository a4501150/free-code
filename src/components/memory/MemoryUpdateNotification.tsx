import { homedir } from 'os'
import { relative } from 'path'
import { getCwd } from '../../utils/cwd.js'

export function getRelativeMemoryPath(path: string): string {
  const homeDir = homedir()
  const cwd = getCwd()

  const relativeToHome = path.startsWith(homeDir)
    ? '~' + path.slice(homeDir.length)
    : null

  const relativeToCwd = path.startsWith(cwd) ? './' + relative(cwd, path) : null

  if (relativeToHome && relativeToCwd) {
    return relativeToHome.length <= relativeToCwd.length
      ? relativeToHome
      : relativeToCwd
  }

  return relativeToHome || relativeToCwd || path
}
