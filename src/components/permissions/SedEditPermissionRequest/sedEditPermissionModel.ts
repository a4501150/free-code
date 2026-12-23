import { relative } from 'path'
import { getCwd } from 'src/utils/cwd.js'
import { isENOENT } from 'src/utils/errors.js'
import { detectEncodingForResolvedPath } from 'src/utils/fileRead.js'
import { getFsImplementation } from 'src/utils/fsOperations.js'
import { BashTool } from '../../../tools/BashTool/BashTool.js'
import {
  applySedSubstitution,
  type SedEditInfo,
} from '../../../tools/BashTool/sedEditParser.js'

export type SedFileReadResult = { oldContent: string; fileExists: boolean }

export function relativeToCwd(filePath: string): string {
  return relative(getCwd(), filePath)
}

// Read file content async so mount doesn't block React commit on disk I/O.
// Large files would otherwise hang the dialog before it renders.
export async function loadSedFileContent(
  filePath: string,
): Promise<SedFileReadResult> {
  try {
    // Detect encoding first (sync 4KB read — negligible) so UTF-16LE BOMs
    // render correctly.
    const encoding = detectEncodingForResolvedPath(filePath)
    const raw = await getFsImplementation().readFile(filePath, { encoding })
    return {
      oldContent: raw.replaceAll('\r\n', '\n'),
      fileExists: true,
    }
  } catch (e: unknown) {
    if (!isENOENT(e)) throw e
    return { oldContent: '', fileExists: false }
  }
}

export function computeSedEditPreview(
  oldContent: string,
  fileExists: boolean,
  sedInfo: SedEditInfo,
): { newContent: string; hasChanges: boolean; noChangesMessage: string } {
  const newContent = applySedSubstitution(oldContent, sedInfo)
  return {
    newContent,
    hasChanges: oldContent !== newContent,
    noChangesMessage: !fileExists
      ? 'File does not exist'
      : 'Pattern did not match any content',
  }
}

// Parse input and add _simulatedSedEdit to ensure what user previewed
// is exactly what gets written (prevents sed/JS regex differences)
export function parseSedPermissionInput(
  input: unknown,
  filePath: string,
  newContent: string,
) {
  const parsed = BashTool.inputSchema.parse(input)
  return {
    ...parsed,
    _simulatedSedEdit: {
      filePath,
      newContent,
    },
  }
}
