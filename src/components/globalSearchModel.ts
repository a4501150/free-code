import { resolve as resolvePath } from 'path'
import { getCwd } from '../utils/cwd.js'
import { openFileInExternalEditor } from '../utils/editor.js'
import { relativePath } from '../utils/permissions/filesystem.js'
import { readFileInRange } from '../utils/readFileInRange.js'
import { ripGrepStream } from '../utils/ripgrep.js'

export type SearchMatch = {
  file: string
  line: number
  text: string
}

export const MAX_SEARCH_MATCHES_PER_FILE = 10
export const MAX_TOTAL_SEARCH_MATCHES = 500

export function getSearchMatchKey(m: SearchMatch): string {
  return `${m.file}:${m.line}`
}

/**
 * Parse a ripgrep -n --no-heading output line: "path:line:text".
 * Windows paths may contain a drive letter ("C:\..."), so a simple split on
 * the first colon would mangle the path — use a regex that captures up to
 * the first :<digits>: instead.
 */
export function parseRipgrepLine(line: string): SearchMatch | null {
  const m = /^(.*?):(\d+):(.*)$/.exec(line)
  if (!m) return null
  const [, file, lineStr, text] = m
  const lineNum = Number(lineStr)
  if (!file || !Number.isFinite(lineNum)) return null
  return { file, line: lineNum, text: text ?? '' }
}

export function filterSearchMatchesForQuery(
  matches: readonly SearchMatch[],
  queryLower: string,
): SearchMatch[] {
  return matches.filter(match => match.text.toLowerCase().includes(queryLower))
}

export function mergeSearchMatches(
  prev: readonly SearchMatch[],
  parsed: readonly SearchMatch[],
): SearchMatch[] {
  const seen = new Set(prev.map(getSearchMatchKey))
  const fresh = parsed.filter(p => !seen.has(getSearchMatchKey(p)))
  if (!fresh.length) return prev as SearchMatch[]
  const next = [...prev, ...fresh]
  return next.length > MAX_TOTAL_SEARCH_MATCHES
    ? next.slice(0, MAX_TOTAL_SEARCH_MATCHES)
    : next
}

export async function runGlobalSearch({
  query,
  controller,
  onBatch,
  onTruncated,
}: {
  query: string
  controller: AbortController
  onBatch: (parsed: SearchMatch[]) => void
  onTruncated: () => void
}): Promise<void> {
  const cwd = getCwd()
  let collected = 0
  await ripGrepStream(
    // -e disambiguates pattern from options when the query starts with '-'
    // (e.g. searching for "--verbose" or "-rf").
    [
      '-n',
      '--no-heading',
      '-i',
      '-m',
      String(MAX_SEARCH_MATCHES_PER_FILE),
      '-F',
      '-e',
      query,
    ],
    cwd,
    controller.signal,
    lines => {
      if (controller.signal.aborted) return
      const parsed: SearchMatch[] = []
      for (const line of lines) {
        const m = parseRipgrepLine(line)
        if (!m) continue
        const rel = relativePath(cwd, m.file)
        parsed.push({ ...m, file: rel.startsWith('..') ? m.file : rel })
      }
      if (!parsed.length) return
      collected += parsed.length
      onBatch(parsed)
      if (collected >= MAX_TOTAL_SEARCH_MATCHES) {
        controller.abort()
        onTruncated()
      }
    },
  )
}

export function readGlobalSearchPreview(
  match: SearchMatch,
  contextLines: number,
  signal: AbortSignal,
) {
  const absolute = resolvePath(getCwd(), match.file)
  const start = Math.max(0, match.line - contextLines - 1)
  return readFileInRange(
    absolute,
    start,
    contextLines * 2 + 1,
    undefined,
    signal,
  )
}

export function openSearchMatchInEditor(match: SearchMatch): void {
  openFileInExternalEditor(resolvePath(getCwd(), match.file), match.line)
}
