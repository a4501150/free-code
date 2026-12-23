import * as path from 'path'
import { generateFileSuggestions } from '../hooks/fileSuggestions.js'
import { getCwd } from '../utils/cwd.js'
import { openFileInExternalEditor } from '../utils/editor.js'
import { readFileInRange } from '../utils/readFileInRange.js'

export async function searchQuickOpenFiles(query: string): Promise<string[]> {
  const items = await generateFileSuggestions(query, true)
  // Filter out directory entries — they come back with a trailing path.sep
  // from getTopLevelPaths() and would cause readFileInRange to throw EISDIR,
  // leaving the preview pane stuck on "Loading preview…".
  // Normalize separators to '/' so truncatePathMiddle (which uses
  // lastIndexOf('/')) can find the filename on Windows too.
  return items
    .filter(i => i.id.startsWith('file-'))
    .map(i => i.displayText)
    .filter(p => !p.endsWith(path.sep))
    .map(p => p.split(path.sep).join('/'))
}

export function readQuickOpenPreview(
  filePath: string,
  lines: number,
  signal: AbortSignal,
) {
  const absolute = path.resolve(getCwd(), filePath)
  return readFileInRange(absolute, 0, lines, undefined, signal)
}

export function openQuickOpenFile(filePath: string): void {
  openFileInExternalEditor(path.resolve(getCwd(), filePath))
}
