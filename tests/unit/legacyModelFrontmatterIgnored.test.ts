import { describe, expect, test } from 'bun:test'
import { parseSkillFrontmatterFields } from '../../src/skills/loadSkillsDir.js'
import {
  parseAgentFromJson,
  parseAgentFromMarkdown,
} from '../../src/tools/AgentTool/loadAgentsDir.js'

describe('legacy model frontmatter is ignored', () => {
  test('agent markdown model field does not reach the definition', () => {
    const agent = parseAgentFromMarkdown(
      '/tmp/Legacy.md',
      '/tmp',
      {
        name: 'Legacy',
        description: 'Legacy agent',
        model: 'utility',
      },
      'Prompt body',
      'userSettings',
    )
    expect(agent).not.toBeNull()
    expect('model' in (agent as object)).toBe(false)
  })

  test('agent JSON model field does not reach the definition', () => {
    const agent = parseAgentFromJson('Legacy', {
      description: 'Legacy agent',
      prompt: 'Prompt body',
      model: 'anthropic:claude-opus-4-1',
    })
    expect(agent).not.toBeNull()
    expect('model' in (agent as object)).toBe(false)
  })

  test('skill/command frontmatter model field is ignored', () => {
    const parsed = parseSkillFrontmatterFields(
      { description: 'Legacy skill', model: 'anthropic:claude-sonnet-4-5' },
      'Skill body',
      'legacy-skill',
    )
    expect('model' in parsed).toBe(false)
  })
})
