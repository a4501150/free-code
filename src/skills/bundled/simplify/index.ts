import { AGENT_TOOL_NAME } from '../../../tools/AgentTool/constants.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

export function registerSimplifySkill(): void {
  registerBundledSkillDir({
    name: 'simplify',
    skillMd,
    prepare: () => ({ agentTool: AGENT_TOOL_NAME }),
  })
}
