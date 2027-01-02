import { isAutoMemoryEnabled } from '../../../memdir/paths.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

export function registerRememberSkill(): void {
  registerBundledSkillDir({
    name: 'remember',
    skillMd,
    isEnabled: () => isAutoMemoryEnabled(),
  })
}
