import { maybeMarkProjectOnboardingComplete } from '../../../projectOnboardingState.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

export function registerInitSkill(): void {
  registerBundledSkillDir({
    name: 'init',
    skillMd,
    onInvoke: maybeMarkProjectOnboardingComplete,
  })
}
