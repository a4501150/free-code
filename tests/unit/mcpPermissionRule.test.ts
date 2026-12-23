import { describe, expect, test } from 'bun:test'

import {
  getDenyRuleForTool,
  toolAlwaysAllowedRule,
} from '../../src/utils/permissions/permissions.js'
import {
  getEmptyToolPermissionContext,
  type ToolPermissionContext,
} from '../../src/Tool.js'
import { validatePermissionRule } from '../../src/utils/settings/permissionValidation.js'

function ctx(
  kind: 'allow' | 'deny' | 'ask',
  ...rules: string[]
): ToolPermissionContext {
  const key = `always${kind[0]!.toUpperCase()}${kind.slice(1)}Rules` as
    | 'alwaysAllowRules'
    | 'alwaysDenyRules'
    | 'alwaysAskRules'
  return {
    ...getEmptyToolPermissionContext(),
    [key]: { localSettings: rules },
  }
}

type ToolLike = Parameters<typeof toolAlwaysAllowedRule>[1]

function tool(name: string): ToolLike {
  return { name }
}

describe('"mcp__*" permission rule', () => {
  test('allows every MCP tool regardless of server', () => {
    const context = ctx('allow', 'mcp__*')
    expect(
      toolAlwaysAllowedRule(context, tool('mcp__slack-mcp__slack_send')),
    ).not.toBeNull()
    expect(
      toolAlwaysAllowedRule(context, tool('mcp__agent-browser__web_fetch')),
    ).not.toBeNull()
  })

  test('does not allow non-MCP tools', () => {
    const context = ctx('allow', 'mcp__*')
    expect(toolAlwaysAllowedRule(context, tool('Bash'))).toBeNull()
    expect(toolAlwaysAllowedRule(context, tool('Read'))).toBeNull()
  })

  test('applies to deny rules too', () => {
    const context = ctx('deny', 'mcp__*')
    expect(
      getDenyRuleForTool(context, tool('mcp__slack-mcp__slack_send')),
    ).not.toBeNull()
    expect(getDenyRuleForTool(context, tool('Bash'))).toBeNull()
  })

  test('wildcard server with a tool name matches that tool on any server', () => {
    const context = ctx('allow', 'mcp__*__web_fetch')
    expect(
      toolAlwaysAllowedRule(context, tool('mcp__agent-browser__web_fetch')),
    ).not.toBeNull()
    expect(
      toolAlwaysAllowedRule(context, tool('mcp__agent-browser__web_search')),
    ).toBeNull()
  })

  test('specific server rules keep working', () => {
    const context = ctx('allow', 'mcp__slack-mcp')
    expect(
      toolAlwaysAllowedRule(context, tool('mcp__slack-mcp__slack_send')),
    ).not.toBeNull()
    expect(
      toolAlwaysAllowedRule(context, tool('mcp__agent-browser__web_fetch')),
    ).toBeNull()
  })
})

describe('validatePermissionRule for "mcp__*"', () => {
  test('accepts "mcp__*"', () => {
    expect(validatePermissionRule('mcp__*').valid).toBe(true)
  })
})
