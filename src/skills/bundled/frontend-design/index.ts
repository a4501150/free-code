// Adapted from anthropics/claude-plugins-official plugins/frontend-design
// 1.1.1 (upstream commit c9308d8f). Upstream is Apache-2.0 (see
// LICENSE.txt). Local changes: vendor references removed,
// repository conventions added, detail split into reference files.

import { registerBundledSkillDir } from '../../bundledSkills.js'
import antiDefaults from './reference/anti-defaults.md' with { type: 'text' }
import typography from './reference/typography.md' with { type: 'text' }
import writing from './reference/writing.md' with { type: 'text' }
import license from './LICENSE.txt' with { type: 'text' }
import skillMd from './SKILL.md' with { type: 'text' }

export function registerFrontendDesignSkill(): void {
  registerBundledSkillDir({
    name: 'frontend-design',
    skillMd,
    files: {
      'reference/anti-defaults.md': antiDefaults,
      'reference/typography.md': typography,
      'reference/writing.md': writing,
      'LICENSE.txt': license,
    },
  })
}
