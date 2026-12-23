import { logError } from 'src/utils/log.js'
import { SKILL_TOOL_NAME } from '../../../tools/SkillTool/constants.js'
import { SkillTool } from '../../../tools/SkillTool/SkillTool.js'
import type { PermissionDecision } from '../../../utils/permissions/PermissionResult.js'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'

export function parseSkillToolInput(input: unknown): string {
  const result = SkillTool.inputSchema.safeParse(input)
  if (!result.success) {
    logError(
      new Error(`Failed to parse skill tool input: ${result.error.message}`),
    )
    return ''
  }
  return result.data.skill
}

export function getSkillPermissionCommandDescription(
  permissionResult: PermissionDecision,
): string | undefined {
  const commandObj =
    permissionResult.behavior === 'ask' &&
    permissionResult.metadata &&
    'command' in permissionResult.metadata
      ? permissionResult.metadata.command
      : undefined
  return commandObj?.description
}

export function getSkillCommandPrefix(skill: string): string | undefined {
  const spaceIndex = skill.indexOf(' ')
  return spaceIndex > 0 ? skill.substring(0, spaceIndex) : undefined
}

export function buildSkillAllowUpdates(
  skill: string,
  mode: 'exact' | 'prefix',
): PermissionUpdate[] {
  const ruleContent =
    mode === 'exact' ? skill : `${getSkillCommandPrefix(skill) ?? skill}:*`
  return [
    {
      type: 'addRules',
      rules: [
        {
          toolName: SKILL_TOOL_NAME,
          ruleContent,
        },
      ],
      behavior: 'allow',
      destination: 'localSettings',
    },
  ]
}
