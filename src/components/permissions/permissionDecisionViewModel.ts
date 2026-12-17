import chalk from 'chalk'
import type { ToolPermissionContext } from '../../Tool.js'
import type { PermissionMode } from '../../utils/permissions/PermissionMode.js'
import { permissionModeTitle } from '../../utils/permissions/PermissionMode.js'
import type {
  PermissionDecision,
  PermissionDecisionReason,
} from '../../utils/permissions/PermissionResult.js'
import { extractRules } from '../../utils/permissions/PermissionUpdate.js'
import type { PermissionUpdate } from '../../utils/permissions/PermissionUpdateSchema.js'
import { permissionRuleValueToString } from '../../utils/permissions/permissionRuleParser.js'
import { detectUnreachableRules } from '../../utils/permissions/shadowedRuleDetection.js'
import { getSettingSourceDisplayNameLowercase } from '../../utils/settings/constants.js'

export function decisionReasonDisplayString(
  decisionReason: PermissionDecisionReason & {
    type: Exclude<PermissionDecisionReason['type'], 'subcommandResults'>
  },
): string {
  if (decisionReason.type === 'classifier') {
    return `${chalk.bold(decisionReason.classifier)} classifier: ${decisionReason.reason}`
  }
  switch (decisionReason.type) {
    case 'rule':
      return `${chalk.bold(permissionRuleValueToString(decisionReason.rule.ruleValue))} rule from ${getSettingSourceDisplayNameLowercase(decisionReason.rule.source)}`
    case 'mode':
      return `${permissionModeTitle(decisionReason.mode)} mode`
    case 'workingDir':
      return decisionReason.reason
    case 'safetyCheck':
    case 'other':
      return decisionReason.reason
    case 'permissionPromptTool':
      return `${chalk.bold(decisionReason.permissionPromptToolName)} permission prompt tool`
    case 'hook':
      return decisionReason.reason
        ? `${chalk.bold(decisionReason.hookName)} hook: ${decisionReason.reason}`
        : `${chalk.bold(decisionReason.hookName)} hook`
    case 'asyncAgent':
      return decisionReason.reason
    default:
      return ''
  }
}

export function extractSuggestedDirectories(
  updates: PermissionUpdate[] | undefined,
): string[] {
  if (!updates) return []

  return updates.flatMap(update => {
    switch (update.type) {
      case 'addDirectories':
        return update.directories
      default:
        return []
    }
  })
}

export function extractSuggestedMode(
  updates: PermissionUpdate[] | undefined,
): PermissionMode | undefined {
  if (!updates) return undefined
  const update = updates.findLast(u => u.type === 'setMode')
  return update?.type === 'setMode' ? update.mode : undefined
}

export function getUnreachableRulesForDecision({
  toolPermissionContext,
  toolName,
  suggestions,
}: {
  toolPermissionContext: ToolPermissionContext
  toolName?: string
  suggestions: PermissionUpdate[] | undefined
}) {
  const all = detectUnreachableRules(toolPermissionContext)
  const suggestedRules = extractRules(suggestions)

  // A rule matches if it has the same toolName and ruleContent
  if (suggestedRules.length > 0) {
    return all.filter(u =>
      suggestedRules.some(
        suggested =>
          suggested.toolName === u.rule.ruleValue.toolName &&
          suggested.ruleContent === u.rule.ruleValue.ruleContent,
      ),
    )
  }

  if (toolName) {
    return all.filter(u => u.rule.ruleValue.toolName === toolName)
  }

  return all
}

export function getSuggestionData(permissionResult: PermissionDecision) {
  return 'suggestions' in permissionResult
    ? permissionResult.suggestions
    : undefined
}
