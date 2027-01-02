import type { ToolUseContext } from '../../src/Tool.js'
import type { Command } from '../../src/types/command.js'
import { getBundledSkills } from '../../src/skills/bundledSkills.js'

export type PromptSkill = Extract<Command, { type: 'prompt' }>

export const fakeSkillContext = {
  messages: [],
  getAppState: () => ({
    toolPermissionContext: { alwaysAllowRules: {} },
  }),
} as unknown as ToolUseContext

export function ensureBundledSkill(
  name: string,
  register: () => void,
): PromptSkill {
  let skill = getBundledSkills().find(s => s.name === name)
  if (!skill) {
    register()
    skill = getBundledSkills().find(s => s.name === name)
  }
  if (!skill || skill.type !== 'prompt') {
    throw new Error(`expected prompt skill ${name}`)
  }
  return skill
}

export async function promptText(
  skill: PromptSkill,
  args = '',
): Promise<string> {
  const blocks = await skill.getPromptForCommand(args, fakeSkillContext)
  return blocks.map(b => (b.type === 'text' ? b.text : '')).join('\n')
}
