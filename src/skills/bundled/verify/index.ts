import { registerBundledSkillDir } from '../../bundledSkills.js'
import cliExample from './examples/cli.md' with { type: 'text' }
import serverExample from './examples/server.md' with { type: 'text' }
import skillMd from './SKILL.md' with { type: 'text' }

export function registerVerifySkill(): void {
  registerBundledSkillDir({
    name: 'verify',
    skillMd,
    files: {
      'examples/cli.md': cliExample,
      'examples/server.md': serverExample,
    },
  })
}
