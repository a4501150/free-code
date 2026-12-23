import { describe, expect, test } from 'bun:test'
import { lstatSync, readFileSync, statSync } from 'fs'
import { join } from 'path'

import { spawnSync } from 'child_process'

const repoRoot = join(import.meta.dir, '..', '..')

function read(relPath: string): string {
  return readFileSync(join(repoRoot, relPath), 'utf8')
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

describe('repo layout', () => {
  test('CLAUDE.md stays a symlink to AGENTS.md', () => {
    expect(lstatSync(join(repoRoot, 'CLAUDE.md')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(repoRoot, 'CLAUDE.md'), 'utf8')).toBe(
      readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8'),
    )
  })

  test('AGENTS.md stays within its context budget', () => {
    // Root instructions carry every session's context window. The budget is
    // the post-audit size plus a small growth margin: to add a line here,
    // first argue why no check can catch the failure it prevents — or write
    // the check and link it from the header note. Raised from 11_000 for the
    // session core + wire subsystem (its silent-failure facts have no
    // equivalent check); the branch's duplicated bullets were folded back
    // into the governing files' comments instead.
    const size = statSync(join(repoRoot, 'AGENTS.md')).size
    expect(size).toBeLessThan(13_000)
  })

  test('webui generated assets stay git-ignored', () => {
    const res = spawnSync(
      'git',
      ['check-ignore', '-q', 'src/webui/generated/assets.ts'],
      { cwd: repoRoot },
    )
    expect(res.status).toBe(0)
  })
})

describe('CDN pins are lockstep pairs', () => {
  test('KaTeX npm dep matches the CDN pin', () => {
    const pkg = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>
    }
    const pin = read('src/webui/client/mathRender.ts').match(
      /KATEX_VERSION = '([^']+)'/,
    )?.[1]
    expect(pin).toBeDefined()
    expect(pkg.dependencies['katex']).toBe(pin)
  })

  test('xterm headless dep matches the client CDN pin', () => {
    const pkg = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>
    }
    const pin = read('src/webui/client/components/TerminalView.tsx').match(
      /XTERM_VERSION = '([^']+)'/,
    )?.[1]
    expect(pin).toBeDefined()
    expect(pkg.dependencies['@xterm/headless']).toBe(pin)
  })
})

describe('panels isolation', () => {
  // Contract from src/components/panels/README.md: panels render from neutral
  // props only — no AppState store access, no host-module imports. This test
  // replaces the prose's enforcement role.
  const forbiddenIdent =
    /\b(useAppState\b|useAppStateStore\b|useSetAppState\b|getAppState\b)/
  const forbiddenImport = /['"][^'"]*\/(screens|hooks\/repl|components\/repl)\//

  function walk(dir: string, found: string[] = []): string[] {
    for (const entry of Array.from(
      require('fs').readdirSync(dir, { withFileTypes: true }),
    ) as Array<{ name: string; isDirectory(): boolean }>) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, found)
        continue
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue
      const src = stripComments(readFileSync(full, 'utf8'))
      const ident = src.match(forbiddenIdent)
      const imp = src.match(forbiddenImport)
      if (ident || imp) {
        found.push(
          `${full.slice(repoRoot.length + 1)}: ` +
            [ident?.[0], imp?.[0]].filter(Boolean).join(', '),
        )
      }
    }
    return found
  }

  test('no panel file touches the AppState store or host modules', () => {
    const violations = walk(join(repoRoot, 'src/components/panels'))
    expect(violations).toEqual([])
  })
})

describe('build script rejects typos', () => {
  test('unknown flag fails fast', () => {
    const res = spawnSync('bun', ['run', './scripts/build.ts', '--devv'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('--devv')
  })

  test('unknown feature name fails fast', () => {
    const res = spawnSync(
      'bun',
      ['run', './scripts/build.ts', '--feature=VERIFY_PLAN'],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    // Known feature must pass validation — only a clean exit or a later
    // build-stage failure is acceptable here.
    expect(res.stderr).not.toContain('Unknown feature')
  })

  test('typoed feature fails fast', () => {
    const res = spawnSync(
      'bun',
      ['run', './scripts/build.ts', '--feature=VERIFYY_PLAN'],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('Unknown feature')
  })
})
