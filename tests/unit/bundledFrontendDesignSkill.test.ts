import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  ensureBundledSkill,
  promptText,
} from '../helpers/bundledSkillTestUtils.js'
import { registerFrontendDesignSkill } from '../../src/skills/bundled/frontend-design/index.js'
import { MAX_LISTING_DESC_CHARS } from '../../src/tools/SkillTool/prompt.js'

const repoRoot = join(import.meta.dir, '..', '..')

describe('bundled frontend-design skill', () => {
  test('registers within the listing description budget', () => {
    const skill = ensureBundledSkill(
      'frontend-design',
      registerFrontendDesignSkill,
    )
    expect(skill.source).toBe('bundled')
    expect(skill.userInvocable).toBe(true)
    expect(skill.description.length).toBeLessThanOrEqual(MAX_LISTING_DESC_CHARS)
  })

  test('prompt strips vendor references, adds repo guidance, forwards args', async () => {
    const skill = ensureBundledSkill(
      'frontend-design',
      registerFrontendDesignSkill,
    )
    const text = await promptText(skill, 'redesign the settings page')

    expect(text).not.toContain('Anthropic')
    expect(text).not.toContain('Claude')
    expect(text).toContain('src/webui/client/styles/')
    expect(text).toContain('src/ink/')
    expect(text).toContain('Base directory for this skill:')
    expect(text).toContain('redesign the settings page')
  })

  test('reference files are sanitized and include the license', () => {
    const skillDir = join(repoRoot, 'src/skills/bundled/frontend-design')
    const files = [
      'SKILL.md',
      'reference/anti-defaults.md',
      'reference/typography.md',
      'reference/writing.md',
      'LICENSE.txt',
    ]
    for (const rel of files) {
      const content = readFileSync(join(skillDir, rel), 'utf8')
      expect(content).not.toContain('Anthropic')
      expect(content).not.toContain('Claude')
    }
    expect(readFileSync(join(skillDir, 'LICENSE.txt'), 'utf8')).toContain(
      'Apache License',
    )
  })
})
