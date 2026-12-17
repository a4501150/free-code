import { relative } from 'path'
import type { z } from 'zod/v4'
import { getCwd } from '../../../utils/cwd.js'
import { getPatchFromContents } from '../../../utils/diff.js'
import { isENOENT } from '../../../utils/errors.js'
import { convertLeadingTabsToSpaces } from '../../../utils/file.js'
import { readFileSync } from '../../../utils/fileRead.js'
import { FileWriteTool } from '../../../tools/FileWriteTool/FileWriteTool.js'
import {
  createContentDiffConfig,
  type IDEDiffSupport,
} from '../FilePermissionDialog/ideDiffConfig.js'

export type FileWriteToolInput = z.infer<typeof FileWriteTool.inputSchema>

export function relativeToCwd(filePath: string): string {
  return relative(getCwd(), filePath)
}

export function readOldFileState(filePath: string): {
  fileExists: boolean
  oldContent: string
} {
  try {
    return { fileExists: true, oldContent: readFileSync(filePath) }
  } catch (e) {
    if (!isENOENT(e)) throw e
    return { fileExists: false, oldContent: '' }
  }
}

export function getFileWriteActionText(
  fileExists: boolean,
): 'overwrite' | 'create' {
  return fileExists ? 'overwrite' : 'create'
}

export function computeFileWriteDiffHunks({
  filePath,
  content,
  fileExists,
  oldContent,
}: {
  filePath: string
  content: string
  fileExists: boolean
  oldContent: string
}) {
  if (!fileExists) {
    return null
  }
  return getPatchFromContents({
    filePath,
    oldContent: convertLeadingTabsToSpaces(oldContent),
    newContent: convertLeadingTabsToSpaces(content),
  })
}

export const ideDiffSupport: IDEDiffSupport<FileWriteToolInput> = {
  getConfig: (input: FileWriteToolInput) => {
    const { oldContent } = readOldFileState(input.file_path)
    return createContentDiffConfig(input.file_path, oldContent, input.content)
  },
  applyChanges: (input: FileWriteToolInput, newContent: string) => ({
    ...input,
    content: newContent,
  }),
}
