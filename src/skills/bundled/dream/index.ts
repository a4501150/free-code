/**
 * /dream skill — trigger memory consolidation.
 *
 * Reads daily logs and session transcripts, then synthesizes them into
 * durable memory files using the consolidation prompt. Uses the existing
 * auto-dream infrastructure (consolidationPrompt, DreamTask).
 */

import { stat } from 'fs/promises'
import { join } from 'path'
import { getOriginalCwd } from '../../../bootstrap/state.js'
import { buildConsolidationPromptValues } from '../../../services/autoDream/consolidationPrompt.js'
import { getAutoMemPath } from '../../../memdir/paths.js'
import { getProjectDir } from '../../../utils/sessionStorage.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

export function registerDreamSkill(): void {
  registerBundledSkillDir({
    name: 'dream',
    skillMd,
    appendArguments: false,
    async prepare(args) {
      const memRoot = getAutoMemPath()
      const transcriptDir = getProjectDir(getOriginalCwd())

      // Check for daily logs directory (assistant-mode layout)
      const logsDir = join(memRoot, 'logs')
      const hasLogs = await stat(logsDir).then(
        stats => stats.isDirectory(),
        () => false,
      )

      let extra = args
      if (hasLogs) {
        extra += extra
          ? '\n\nDaily logs directory exists — prioritize reviewing recent daily log entries.'
          : 'Daily logs directory exists — prioritize reviewing recent daily log entries.'
      }

      return buildConsolidationPromptValues(memRoot, transcriptDir, extra)
    },
  })
}
