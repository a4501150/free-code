import { expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

const repoRoot = join(import.meta.dir, '..', '..')
const baselinePath = join(import.meta.dir, 'commentBaseline.json')

const SCOPE_PATHS = ['src', 'tests', 'scripts', 'env.d.ts']

// A full-line comment is a line whose first non-space token is //, /*, *
// (block-comment continuation), or a {/* JSX comment. Trailing comments on
// code lines are not counted: the ratchet's job is to block comment GROWTH,
// and full-line comments are where prose accretes.
function commentLines(content: string): number {
  let n = 0
  for (const line of content.split('\n')) {
    if (/^\s*(\/\/|\/\*|\*|\{?\/\*)/.test(line)) n++
  }
  return n
}

function auditFiles(): string[] {
  // Tracked files only: git-ignores already exclude generated bundles.
  const listed = Bun.spawnSync(
    ['git', 'ls-files', '-z', '--', ...SCOPE_PATHS],
    { cwd: repoRoot },
  )
  const files = new TextDecoder()
    .decode(listed.stdout)
    .split('\0')
    .filter(p => p.endsWith('.ts') || p.endsWith('.tsx'))
  return files.filter(p => {
    const head = readFileSync(join(repoRoot, p), 'utf8').slice(0, 500)
    // Regenerators rewrite these headers wholesale; their comment count is
    // not this repo's to ratchet.
    return !/DO NOT EDIT|@generated/.test(head)
  })
}

function countComments(): number {
  let total = 0
  for (const file of auditFiles()) {
    total += commentLines(readFileSync(join(repoRoot, file), 'utf8'))
  }
  return total
}

// Deferred hacks sanctioned by the delete-ai-slop audit ride `//TODO:`
// markers; pinning the count stops deferrals from multiplying silently.
function countTodoMarkers(): number {
  let total = 0
  for (const file of auditFiles()) {
    for (const line of readFileSync(join(repoRoot, file), 'utf8').split('\n')) {
      if (/\/\/\s*TODO\b/.test(line)) total++
    }
  }
  return total
}

test('comment line count does not exceed the committed baseline', () => {
  const count = countComments()
  const todos = countTodoMarkers()
  if (process.env.UPDATE_COMMENT_BASELINE) {
    writeFileSync(
      baselinePath,
      JSON.stringify({ commentLines: count, todoMarkers: todos }, null, 2) +
        '\n',
    )
    return
  }
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as {
    commentLines: number
    todoMarkers: number
  }
  // Strict ratchet: a LOWER count also fails so the baseline can never drift
  // above reality. Shrink it with UPDATE_COMMENT_BASELINE=1 bun test
  // tests/unit/commentRatchet.test.ts
  expect(
    count,
    `full-line comment count ${count} vs baseline ${baseline.commentLines}. ` +
      'New comments must earn their keep (see the delete-ai-slop skill); ' +
      'after deleting comments, shrink the baseline with ' +
      'UPDATE_COMMENT_BASELINE=1 bun test tests/unit/commentRatchet.test.ts',
  ).toBe(baseline.commentLines)
  expect(
    todos,
    `//TODO: marker count ${todos} vs baseline ${baseline.todoMarkers}. ` +
      'Every new marker needs explicit approval (delete-ai-slop rubric); ' +
      'resolved ones should delete the marker and shrink the baseline.',
  ).toBe(baseline.todoMarkers)
})
