import { resolve } from 'path'
import { getCwd } from '../../utils/cwd.js'
import { readFileSafe } from '../../utils/file.js'

export function loadDiffFileContext(filePath: string): {
  firstLine: string | null
  fileContent: string | undefined
} {
  if (!filePath) {
    return { firstLine: null, fileContent: undefined }
  }
  const fullPath = resolve(getCwd(), filePath)
  const content = readFileSafe(fullPath)
  return {
    firstLine: content?.split('\n')[0] ?? null,
    fileContent: content ?? undefined,
  }
}
