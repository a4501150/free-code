import {
  CRON_CREATE_TOOL_NAME,
  CRON_DELETE_TOOL_NAME,
  DEFAULT_MAX_AGE_DAYS,
  isAssistantCronEnabled,
} from '../../../tools/ScheduleCronTool/prompt.js'
import { substitutePlaceholders } from '../../../utils/templatePlaceholders.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }
import usageMd from './USAGE.md' with { type: 'text' }

const DEFAULT_INTERVAL = '10m'

const PLACEHOLDERS: Record<string, string> = {
  defaultInterval: DEFAULT_INTERVAL,
  cronCreateTool: CRON_CREATE_TOOL_NAME,
  cronDeleteTool: CRON_DELETE_TOOL_NAME,
  maxAgeDays: String(DEFAULT_MAX_AGE_DAYS),
}

const USAGE_MESSAGE = substitutePlaceholders(usageMd, PLACEHOLDERS)

export function registerLoopSkill(): void {
  registerBundledSkillDir({
    name: 'loop',
    skillMd,
    files: { 'USAGE.md': usageMd },
    isEnabled: isAssistantCronEnabled,
    shortCircuit(args) {
      if (!args.trim()) {
        return USAGE_MESSAGE
      }
      return null
    },
    prepare: () => PLACEHOLDERS,
  })
}
