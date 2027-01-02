import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

export function registerCleanAgentDocsSkill(): void {
  registerBundledSkillDir({
    name: 'clean-agent-docs',
    skillMd,
  })
}
