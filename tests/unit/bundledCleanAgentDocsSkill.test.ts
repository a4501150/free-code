import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { registerCleanAgentDocsSkill } from '../../src/skills/bundled/cleanAgentDocs.js'
import { registerInitSkill } from '../../src/skills/bundled/init.js'
import { getBundledSkills } from '../../src/skills/bundledSkills.js'
import { MAX_LISTING_DESC_CHARS } from '../../src/tools/SkillTool/prompt.js'
import type { ToolUseContext } from '../../src/Tool.js'

const repoRoot = join(import.meta.dir, '..', '..')

function ensureSkill(name: string, register: () => void) {
  let skill = getBundledSkills().find(s => s.name === name)
  if (!skill) {
    register()
    skill = getBundledSkills().find(s => s.name === name)
  }
  return skill
}

describe('bundled clean-agent-docs & init skills', () => {
  test('clean-agent-docs registers with full listing text within budget', () => {
    const skill = ensureSkill('clean-agent-docs', registerCleanAgentDocsSkill)
    expect(skill).toBeDefined()
    expect(skill!.type).toBe('prompt')
    expect(skill!.source).toBe('bundled')
    expect(skill!.userInvocable).toBe(true)

    const listingDesc = `${skill!.description} - ${skill!.whenToUse}`
    expect(listingDesc.length).toBeLessThanOrEqual(MAX_LISTING_DESC_CHARS)
  })

  test('clean-agent-docs prompt is plan-first, protects invariants, and forwards args', async () => {
    const skill = ensureSkill('clean-agent-docs', registerCleanAgentDocsSkill)!
    if (skill.type !== 'prompt') throw new Error('expected prompt skill')

    const blocks = await skill.getPromptForCommand(
      'focus on packages/AGENTS.md',
      {} as ToolUseContext,
    )
    const text = blocks.map(b => (b.type === 'text' ? b.text : '')).join('\n')

    expect(text).toContain('Do NOT modify any file until')
    expect(text).toContain('Security & permission boundaries')
    expect(text).toContain('do not trim or weaken')
    expect(text).toContain('Anything derivable from code is deleted')
    expect(text).toContain('non-derivable traps')
    expect(text).not.toContain('CLAUDE.md')
    expect(text).toContain('focus on packages/AGENTS.md')
  })

  test('init skill stays within listing budget and drops contradictory style/Makefile rules', async () => {
    const skill = ensureSkill('init', registerInitSkill)
    expect(skill).toBeDefined()

    const listingDesc = `${skill!.description} - ${skill!.whenToUse}`
    expect(listingDesc.length).toBeLessThanOrEqual(MAX_LISTING_DESC_CHARS)
    expect(skill!.whenToUse).not.toContain('audit')

    const src = readFileSync(
      join(repoRoot, 'src/skills/bundled/init.ts'),
      'utf8',
    )
    expect(src).not.toContain('List every Makefile target')
    expect(src).not.toContain('Use 2-space indentation')
  })

  test('bundled index wires registerCleanAgentDocsSkill', () => {
    const indexSrc = readFileSync(
      join(repoRoot, 'src/skills/bundled/index.ts'),
      'utf8',
    )
    expect(indexSrc).toContain('registerCleanAgentDocsSkill()')
  })
})
