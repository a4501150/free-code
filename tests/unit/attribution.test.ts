import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import * as modelModule from '../../src/utils/model/model.js'
import * as settingsModule from '../../src/utils/settings/settings.js'

type TestSettings = {
  attribution?: {
    commit?: string | null
    pr?: string | null
  }
}

let settings: TestSettings = {}
let currentModel = 'anthropic:claude-sonnet-4-6'

// Unit tests share one process, and mock.module patches are permanent —
// mocking settings.js/model.js wholesale here froze getInitialSettings and
// getMainLoopModel for every later test file. Spy on the namespaces instead
// and restore after each test; attribution.js reads them through the module
// namespaces at call time, so the spies intercept them.
let restores: Array<{ mockRestore(): void }> = []

beforeEach(() => {
  restores = [
    spyOn(settingsModule, 'getInitialSettings').mockImplementation(
      () => settings as never,
    ),
    spyOn(modelModule, 'getMainLoopModel').mockImplementation(
      () => currentModel as never,
    ),
    spyOn(modelModule, 'getPublicModelDisplayName').mockImplementation(
      (model: string) =>
        (model.startsWith('anthropic:') ? 'Claude Sonnet 4.6' : null) as never,
    ),
  ]
})

afterEach(() => {
  for (const restore of restores) restore.mockRestore()
  restores = []
})

const { getAttributionTexts } = await import('../../src/utils/attribution.js')
const { getCommitAndPRInstructions } =
  await import('../../src/tools/shared/gitInstructions.js')

const HEREDOC_SYNTAX = { commit: 'a HEREDOC', pr: 'a HEREDOC' }

function resetAttributionMocks() {
  settings = {}
  currentModel = 'anthropic:claude-sonnet-4-6'
}

describe('getAttributionTexts', () => {
  test('hides commit and PR attribution by default', () => {
    resetAttributionMocks()

    expect(getAttributionTexts()).toEqual({ commit: '', pr: '' })
  })

  test('uses custom commit attribution', () => {
    resetAttributionMocks()
    settings = {
      attribution: { commit: 'Reviewed-by: Human <human@example.com>' },
    }

    expect(getAttributionTexts()).toEqual({
      commit: 'Reviewed-by: Human <human@example.com>',
      pr: '',
    })
  })

  test('uses custom PR attribution', () => {
    resetAttributionMocks()
    settings = { attribution: { pr: 'Custom PR footer' } }

    expect(getAttributionTexts()).toEqual({
      commit: '',
      pr: 'Custom PR footer',
    })
  })

  test('hides attribution for empty string or null fields', () => {
    resetAttributionMocks()
    settings = { attribution: { commit: '', pr: '' } }
    expect(getAttributionTexts()).toEqual({ commit: '', pr: '' })

    settings = { attribution: { commit: null, pr: null } }
    expect(getAttributionTexts()).toEqual({ commit: '', pr: '' })
  })

  test('expands {model} in commit and PR attribution', () => {
    resetAttributionMocks()
    settings = {
      attribution: {
        commit: 'Co-Authored-By: {model} <you@example.com>',
        pr: 'Generated with {model}',
      },
    }

    expect(getAttributionTexts()).toEqual({
      commit: 'Co-Authored-By: Claude Sonnet 4.6 <you@example.com>',
      pr: 'Generated with Claude Sonnet 4.6',
    })
  })

  test('throws for unknown external models instead of falling back', () => {
    resetAttributionMocks()
    currentModel = 'internal:secret'
    settings = {
      attribution: { commit: 'Co-Authored-By: {model} <you@example.com>' },
    }

    expect(() => getAttributionTexts()).toThrow('no public model name')
  })
})

describe('shared git instructions', () => {
  const repoRoot = process.cwd()

  test('git guidance rides the git_instructions attachment, not tool prompts or the agent prompt', () => {
    const carrierSource = readFileSync(
      join(repoRoot, 'src/utils/attachments.ts'),
      'utf8',
    )
    expect(carrierSource).toContain('getCommitAndPRInstructions')
    expect(carrierSource).toContain("type: 'git_instructions'")
    for (const file of [
      'src/context.ts',
      'src/constants/prompts.ts',
      'src/tools/BashTool/prompt.ts',
      'src/tools/PowerShellTool/prompt.ts',
    ]) {
      const source = readFileSync(join(repoRoot, file), 'utf8')
      expect(source).not.toContain('getCommitAndPRInstructions')
    }
  })

  test('includes commit and PR guidance without attribution by default', () => {
    resetAttributionMocks()

    const section = getCommitAndPRInstructions(HEREDOC_SYNTAX)

    expect(section).toContain('conventional commit format')
    expect(section).not.toContain('Co-Authored-By')
    expect(section).toContain('gh pr create')
    expect(section).not.toContain('Generated with [Free Code](')
  })

  test('includes configured commit and PR attribution', () => {
    resetAttributionMocks()
    settings = {
      attribution: {
        commit: 'Signed-off-by: Bot <bot@example.com>',
        pr: 'Generated with [Free Code](https://example.com)',
      },
    }

    const section = getCommitAndPRInstructions(HEREDOC_SYNTAX)

    expect(section).toContain('Signed-off-by: Bot <bot@example.com>')
    expect(section).toContain('Generated with [Free Code](https://example.com)')
  })

  test('always emits git guidance', () => {
    resetAttributionMocks()
    settings = { attribution: { commit: null, pr: null } }

    const section = getCommitAndPRInstructions(HEREDOC_SYNTAX)

    expect(section).toContain('conventional commit format')
    expect(section).toContain('gh pr create')
  })
})
