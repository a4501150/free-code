import { describe, expect, test } from 'bun:test'
import {
  ensureBundledSkill,
  promptText,
} from '../helpers/bundledSkillTestUtils.js'
import { registerRustAntiSlopSkill } from '../../src/skills/bundled/rust-anti-slop/index.js'
import { MAX_LISTING_DESC_CHARS } from '../../src/tools/SkillTool/prompt.js'

describe('bundled rust-anti-slop skill', () => {
  test('registers with listing text within budget', () => {
    const skill = ensureBundledSkill(
      'rust-anti-slop',
      registerRustAntiSlopSkill,
    )
    expect(skill.source).toBe('bundled')
    expect(skill.userInvocable).toBe(true)
    expect(skill.description.length).toBeLessThanOrEqual(MAX_LISTING_DESC_CHARS)
  })

  test('prompt covers concurrency rules and forwards args', async () => {
    const skill = ensureBundledSkill(
      'rust-anti-slop',
      registerRustAntiSlopSkill,
    )
    const text = await promptText(skill, 'review src/worker.rs')

    expect(text).toContain('Prefer message passing over shared state')
    expect(text).toContain('Prefer **bounded** channels')
    expect(text).toContain('Never hold a guard across `.await`')
    expect(text).toContain('await_holding_lock')
    expect(text).not.toContain('Annotate hot paths')
    expect(text).toContain('review src/worker.rs')
  })
})
