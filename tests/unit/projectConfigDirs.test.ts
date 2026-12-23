import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import {
  getMemoryFilesForNestedDirectory,
  isMemoryFilePath,
} from '../../src/utils/claudemd.js'
import { getProjectDirsUpToHome } from '../../src/utils/markdownConfigLoader.js'

let tmpDir: string | undefined

function makeTempDir(): string {
  tmpDir = mkdtempSync(join(tmpdir(), 'project-config-dirs-'))
  return tmpDir
}

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = undefined
  }
})

describe('project config directory discovery', () => {
  test('markdown config loader scans .claude before .freecode project directories', () => {
    const projectRoot = makeTempDir()
    const nestedCwd = join(projectRoot, 'src', 'nested')
    mkdirSync(nestedCwd, { recursive: true })
    mkdirSync(join(projectRoot, '.claude', 'commands'), { recursive: true })
    mkdirSync(join(projectRoot, '.freecode', 'commands'), { recursive: true })

    expect(getProjectDirsUpToHome('commands', nestedCwd)).toEqual([
      join(projectRoot, '.claude', 'commands'),
      join(projectRoot, '.freecode', 'commands'),
    ])
  })

  test('skill directories use .agents and .freecode, not .claude', () => {
    const projectRoot = makeTempDir()
    const nestedCwd = join(projectRoot, 'src', 'nested')
    mkdirSync(nestedCwd, { recursive: true })
    mkdirSync(join(projectRoot, '.claude', 'skills'), { recursive: true })
    mkdirSync(join(projectRoot, '.agents', 'skills'), { recursive: true })
    mkdirSync(join(projectRoot, '.freecode', 'skills'), { recursive: true })

    expect(getProjectDirsUpToHome('skills', nestedCwd)).toEqual([
      join(projectRoot, '.agents', 'skills'),
      join(projectRoot, '.freecode', 'skills'),
    ])
  })

  test('AGENTS.md discovery loads project and local instructions; rules load from .freecode only', async () => {
    const projectRoot = makeTempDir()
    mkdirSync(join(projectRoot, '.claude', 'rules'), { recursive: true })
    mkdirSync(join(projectRoot, '.freecode', 'rules'), { recursive: true })
    writeFileSync(
      join(projectRoot, '.claude', 'CLAUDE.md'),
      'legacy instructions\n',
    )
    writeFileSync(
      join(projectRoot, '.claude', 'rules', 'legacy.md'),
      'legacy rules\n',
    )
    writeFileSync(
      join(projectRoot, '.freecode', 'CLAUDE.md'),
      'config instructions\n',
    )
    writeFileSync(
      join(projectRoot, '.freecode', 'rules', 'preferred.md'),
      'preferred rules\n',
    )
    writeFileSync(join(projectRoot, 'AGENTS.md'), 'project instructions\n')
    writeFileSync(join(projectRoot, 'AGENTS.local.md'), 'local instructions\n')

    const files = await getMemoryFilesForNestedDirectory(
      projectRoot,
      join(projectRoot, 'src', 'file.ts'),
      new Set(),
    )

    expect(files.map(file => file.content.trim())).toEqual([
      'project instructions',
      'local instructions',
      'preferred rules',
    ])
  })

  test('CLAUDE.md files are no longer loaded', async () => {
    const projectRoot = makeTempDir()
    mkdirSync(join(projectRoot, '.claude'), { recursive: true })
    writeFileSync(
      join(projectRoot, '.claude', 'CLAUDE.md'),
      'legacy instructions\n',
    )

    const files = await getMemoryFilesForNestedDirectory(
      projectRoot,
      join(projectRoot, 'src', 'file.ts'),
      new Set(),
    )

    expect(files).toEqual([])
  })

  test('memory file detection includes AGENTS.md and .freecode rules', () => {
    expect(
      isMemoryFilePath(join('project', '.freecode', 'rules', 'style.md')),
    ).toBe(true)
    expect(isMemoryFilePath(join('project', 'AGENTS.md'))).toBe(true)
    expect(isMemoryFilePath(join('project', 'AGENTS.local.md'))).toBe(true)
    expect(isMemoryFilePath(join('project', '.freecode', 'CLAUDE.md'))).toBe(
      false,
    )
    expect(isMemoryFilePath(join('project', 'CLAUDE.md'))).toBe(false)
    expect(isMemoryFilePath(join('project', '.freecode', 'notes.md'))).toBe(
      false,
    )
  })
})
