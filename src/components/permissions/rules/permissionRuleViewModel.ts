import { BashTool } from '../../../tools/BashTool/BashTool.js'
import type { PermissionRuleValue } from '../../../utils/permissions/PermissionRule.js'
import { permissionRuleValueToString } from '../../../utils/permissions/permissionRuleParser.js'

export type PermissionRuleDescription =
  | { kind: 'bash-prefix'; prefix: string }
  | { kind: 'bash-command'; command: string }
  | { kind: 'bash-any' }
  | { kind: 'tool-any'; toolName: string }
  | null

export function describePermissionRule(
  ruleValue: PermissionRuleValue,
): PermissionRuleDescription {
  if (ruleValue.toolName === BashTool.name) {
    if (ruleValue.ruleContent) {
      if (ruleValue.ruleContent.endsWith(':*')) {
        return {
          kind: 'bash-prefix',
          prefix: ruleValue.ruleContent.slice(0, -2),
        }
      }
      return { kind: 'bash-command', command: ruleValue.ruleContent }
    }
    return { kind: 'bash-any' }
  }
  if (!ruleValue.ruleContent) {
    return { kind: 'tool-any', toolName: ruleValue.toolName }
  }
  return null
}

export function getPermissionRuleExamples(): {
  mcpExample: string
  bashExample: string
} {
  return {
    mcpExample: permissionRuleValueToString({
      toolName: 'mcp__agent-browser__web_fetch',
    }),
    bashExample: permissionRuleValueToString({
      toolName: BashTool.name,
      ruleContent: 'ls:*',
    }),
  }
}
