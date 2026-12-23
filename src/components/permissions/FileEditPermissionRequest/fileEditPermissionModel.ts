import { relative } from 'path'
import type { z } from 'zod/v4'
import { getCwd } from 'src/utils/cwd.js'
import { isENOENT } from 'src/utils/errors.js'
import { readFileSync } from 'src/utils/fileRead.js'
import { planInputAgainst } from '../../../tools/FileEditTool/planning.js'
import { FileEditTool } from '../../../tools/FileEditTool/FileEditTool.js'
import {
  createContentDiffConfig,
  type IDEDiffSupport,
} from '../FilePermissionDialog/ideDiffConfig.js'

export type FileEditInput = z.infer<typeof FileEditTool.inputSchema>

export function parseFileEditInput(input: unknown): FileEditInput {
  return FileEditTool.inputSchema.parse(input)
}

export function relativeToCwd(filePath: string): string {
  return relative(getCwd(), filePath)
}

function readOldContent(filePath: string): string {
  try {
    return readFileSync(filePath)
  } catch (e) {
    if (!isENOENT(e)) throw e
    return ''
  }
}

export function computeNewContent(input: FileEditInput): {
  oldContent: string
  newContent: string
} {
  const oldContent = readOldContent(input.file_path)
  const r = planInputAgainst(oldContent, input)
  return { oldContent, newContent: r.ok ? r.plan.updatedContent : oldContent }
}

export const ideDiffSupport: IDEDiffSupport<FileEditInput> = {
  getConfig: (input: FileEditInput) => {
    const { oldContent, newContent } = computeNewContent(input)
    return createContentDiffConfig(input.file_path, oldContent, newContent)
  },
  applyChanges: (input: FileEditInput, newContent: string) => ({
    ...input,
    _overrideContent: { newContent },
  }),
}
