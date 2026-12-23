import { mkdir, writeFile } from 'fs/promises'
import { clearMemoryFileCaches, getMemoryFiles } from '../../utils/claudemd.js'
import { getClaudeConfigHomeDir } from '../../utils/envUtils.js'
import { getErrnoCode } from '../../utils/errors.js'
import { logError } from '../../utils/log.js'
import { editFileInEditor } from '../../utils/promptEditor.js'

export type OpenMemoryFileResult =
  | { ok: true; memoryPath: string; editorHint: string }
  | { ok: false; message: string }

export async function openMemoryFileInEditor(
  memoryPath: string,
): Promise<OpenMemoryFileResult> {
  try {
    // Create claude directory if it doesn't exist (idempotent with recursive)
    if (memoryPath.includes(getClaudeConfigHomeDir())) {
      await mkdir(getClaudeConfigHomeDir(), { recursive: true })
    }

    // Create file if it doesn't exist (wx flag fails if file exists,
    // which we catch to preserve existing content)
    try {
      await writeFile(memoryPath, '', { encoding: 'utf8', flag: 'wx' })
    } catch (e: unknown) {
      if (getErrnoCode(e) !== 'EEXIST') {
        throw e
      }
    }

    await editFileInEditor(memoryPath)

    let editorSource = 'default'
    let editorValue = ''
    if (process.env.VISUAL) {
      editorSource = '$VISUAL'
      editorValue = process.env.VISUAL
    } else if (process.env.EDITOR) {
      editorSource = '$EDITOR'
      editorValue = process.env.EDITOR
    }

    const editorInfo =
      editorSource !== 'default'
        ? `Using ${editorSource}="${editorValue}".`
        : ''

    const editorHint = editorInfo
      ? `> ${editorInfo} To change editor, set $EDITOR or $VISUAL environment variable.`
      : `> To use a different editor, set the $EDITOR or $VISUAL environment variable.`

    return { ok: true, memoryPath, editorHint }
  } catch (error) {
    logError(error)
    return { ok: false, message: `Error opening memory file: ${error}` }
  }
}

export async function prepareMemoryFiles(): Promise<void> {
  clearMemoryFileCaches()
  await getMemoryFiles()
}
