import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

export function registerRustAntiSlopSkill(): void {
  registerBundledSkillDir({
    name: 'rust-anti-slop',
    skillMd,
  })
}
