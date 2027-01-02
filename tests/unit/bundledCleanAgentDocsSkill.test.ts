import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  ensureBundledSkill,
  promptText,
} from '../helpers/bundledSkillTestUtils.js'
import { registerCleanAgentDocsSkill } from '../../src/skills/bundled/clean-agent-docs/index.js'
import { registerInitSkill } from '../../src/skills/bundled/init/index.js'
import { MAX_LISTING_DESC_CHARS } from '../../src/tools/SkillTool/prompt.js'

const repoRoot = join(import.meta.dir, '..', '..')

describe('bundled clean-agent-docs & init skills', () => {
  test('clean-agent-docs registers with full listing text within budget', () => {
    const skill = ensureBundledSkill(
      'clean-agent-docs',
      registerCleanAgentDocsSkill,
    )
    expect(skill.type).toBe('prompt')
    expect(skill.source).toBe('bundled')
    expect(skill.userInvocable).toBe(true)

    const listingDesc = `${skill.description} - ${skill.whenToUse}`
    expect(listingDesc.length).toBeLessThanOrEqual(MAX_LISTING_DESC_CHARS)
  })

  test('clean-agent-docs prompt is plan-first, protects invariants, and forwards args', async () => {
    const skill = ensureBundledSkill(
      'clean-agent-docs',
      registerCleanAgentDocsSkill,
    )
    const text = await promptText(skill, 'focus on packages/AGENTS.md')

    expect(text).toContain('Do NOT modify any file until')
    expect(text).toContain('Security & permission boundaries')
    expect(text).toContain('do not trim or weaken')
    expect(text).toContain('Anything derivable from code is deleted')
    expect(text).toContain('non-derivable traps')
    expect(text).not.toContain('CLAUDE.md')
    expect(text).toContain('focus on packages/AGENTS.md')
  })

  test('init skill stays within listing budget and drops contradictory style/Makefile rules', async () => {
    const skill = ensureBundledSkill('init', registerInitSkill)

    const listingDesc = `${skill.description} - ${skill.whenToUse}`
    expect(listingDesc.length).toBeLessThanOrEqual(MAX_LISTING_DESC_CHARS)
    expect(skill.whenToUse).not.toContain('audit')

    const src = readFileSync(
      join(repoRoot, 'src/skills/bundled/init/SKILL.md'),
      'utf8',
    )
    expect(src).not.toContain('List every Makefile target')
    expect(src).not.toContain('Use 2-space indentation')
  })
})
