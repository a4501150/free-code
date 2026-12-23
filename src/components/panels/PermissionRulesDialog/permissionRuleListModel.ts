import chalk from 'chalk'
import figures from 'figures'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'
import { applyPermissionUpdate } from '../../../utils/permissions/PermissionUpdate.js'
import type { PermissionUpdateDestination } from '../../../utils/permissions/PermissionUpdateSchema.js'
import type {
  PermissionBehavior,
  PermissionRule,
  PermissionRuleValue,
} from '../../../utils/permissions/PermissionRule.js'
import { permissionRuleValueToString } from '../../../utils/permissions/permissionRuleParser.js'
import {
  getAllowRules,
  getAskRules,
  getDenyRules,
  permissionRuleSourceDisplayString,
} from '../../../utils/permissions/permissions.js'
import type { UnreachableRule } from '../../../utils/permissions/shadowedRuleDetection.js'
import { jsonStringify } from '../../../utils/slowOperations.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import type { Option } from '../../ui/option.js'

export type RulesTabKey = 'allow' | 'ask' | 'deny' | 'workspace'

export type RuleMaps = {
  allowRulesByKey: Map<string, PermissionRule>
  denyRulesByKey: Map<string, PermissionRule>
  askRulesByKey: Map<string, PermissionRule>
}

export function buildRuleMaps(
  toolPermissionContext: ToolPermissionContext,
): RuleMaps {
  const mapRules = (rules: PermissionRule[]) => {
    const map = new Map<string, PermissionRule>()
    rules.forEach(rule => {
      map.set(jsonStringify(rule), rule)
    })
    return map
  }
  return {
    allowRulesByKey: mapRules(getAllowRules(toolPermissionContext)),
    denyRulesByKey: mapRules(getDenyRules(toolPermissionContext)),
    askRulesByKey: mapRules(getAskRules(toolPermissionContext)),
  }
}

export function getPermissionRuleDisplayString(
  rule: PermissionRule | PermissionRuleValue,
): string {
  return permissionRuleValueToString(
    'ruleValue' in rule ? rule.ruleValue : rule,
  )
}

export function getPermissionRuleSourceLabel(rule: PermissionRule): string {
  return `From ${permissionRuleSourceDisplayString(rule.source)}`
}

export function getRuleBehaviorLabel(ruleBehavior: PermissionBehavior): string {
  switch (ruleBehavior) {
    case 'allow':
      return 'allowed'
    case 'deny':
      return 'denied'
    case 'ask':
      return 'ask'
  }
}

export function getRulesOptionsForTab(
  tab: RulesTabKey,
  query: string,
  maps: RuleMaps,
): { options: Option[]; rulesByKey: Map<string, PermissionRule> } {
  const rulesByKey = (() => {
    switch (tab) {
      case 'allow':
        return maps.allowRulesByKey
      case 'deny':
        return maps.denyRulesByKey
      case 'ask':
        return maps.askRulesByKey
      case 'workspace':
        return new Map<string, PermissionRule>()
    }
  })()

  const options: Option[] = []

  // Only show "Add a new rule" for allow and deny tabs (and not when searching)
  if (tab !== 'workspace' && !query) {
    options.push({
      label: `Add a new rule${figures.ellipsis}`,
      value: 'add-new-rule',
    })
  }

  const sortedRuleKeys = Array.from(rulesByKey.keys()).sort((a, b) => {
    const ruleA = rulesByKey.get(a)
    const ruleB = rulesByKey.get(b)
    if (ruleA && ruleB) {
      const ruleAString = permissionRuleValueToString(
        ruleA.ruleValue,
      ).toLowerCase()
      const ruleBString = permissionRuleValueToString(
        ruleB.ruleValue,
      ).toLowerCase()
      return ruleAString.localeCompare(ruleBString)
    }
    return 0
  })

  const lowerQuery = query.toLowerCase()
  for (const ruleKey of sortedRuleKeys) {
    const rule = rulesByKey.get(ruleKey)
    if (rule) {
      const ruleString = permissionRuleValueToString(rule.ruleValue)
      if (query && !ruleString.toLowerCase().includes(lowerQuery)) {
        continue
      }
      options.push({
        label: ruleString,
        value: ruleKey,
      })
    }
  }

  return { options, rulesByKey }
}

export function getNextRuleFocusKey(
  options: Option[],
  selectedRule: PermissionRule,
): string | undefined {
  const selectedKey = jsonStringify(selectedRule)
  const ruleKeys = options
    .filter(opt => opt.value !== 'add-new-rule')
    .map(opt => opt.value)
  const currentIndex = ruleKeys.indexOf(selectedKey)

  let nextFocusKey: string | undefined
  if (currentIndex !== -1) {
    if (currentIndex < ruleKeys.length - 1) {
      nextFocusKey = ruleKeys[currentIndex + 1]
    } else if (currentIndex > 0) {
      nextFocusKey = ruleKeys[currentIndex - 1]
    }
  }
  return nextFocusKey
}

export function buildAddedRulesChangeMessages(
  rules: PermissionRule[],
  unreachable?: UnreachableRule[],
): string[] {
  const messages: string[] = []
  for (const rule of rules) {
    messages.push(
      `Added ${rule.ruleBehavior} rule ${chalk.bold(permissionRuleValueToString(rule.ruleValue))}`,
    )
  }

  if (unreachable && unreachable.length > 0) {
    for (const u of unreachable) {
      const severity = u.shadowType === 'deny' ? 'blocked' : 'shadowed'
      messages.push(
        chalk.yellow(
          `${figures.warning} Warning: ${permissionRuleValueToString(u.rule.ruleValue)} is ${severity}`,
        ),
        chalk.dim(`  ${u.reason}`),
        chalk.dim(`  Fix: ${u.fix}`),
      )
    }
  }

  return messages
}

export function buildDeletedRuleChangeMessage(rule: PermissionRule): string {
  return `Deleted ${rule.ruleBehavior} rule ${chalk.bold(permissionRuleValueToString(rule.ruleValue))}`
}

export function buildAddedDirectoryChangeMessage(
  path: string,
  remember: boolean = false,
): string {
  return `Added directory ${chalk.bold(path)} to workspace${remember ? ' and saved to local settings' : ' for this session'}`
}

export function buildRemovedDirectoryChangeMessage(path: string): string {
  return `Removed directory ${chalk.bold(path)} from workspace`
}

export type RulesCancelOutcome =
  | { kind: 'exit'; result: string }
  | { kind: 'dismissed' }

export function buildRulesCancelOutcome({
  changes,
}: {
  changes: string[]
}): RulesCancelOutcome {
  if (changes.length > 0) {
    return { kind: 'exit', result: changes.join('\n') }
  }
  return { kind: 'dismissed' }
}

export function buildAddWorkspaceDirectoryUpdate({
  context,
  path,
  remember = false,
}: {
  context: ToolPermissionContext
  path: string
  remember?: boolean
}): {
  updatedContext: ToolPermissionContext
  permissionUpdate: PermissionUpdate
} {
  const destination: PermissionUpdateDestination = remember
    ? 'localSettings'
    : 'session'

  const permissionUpdate: PermissionUpdate = {
    type: 'addDirectories',
    directories: [path],
    destination,
  }

  return {
    updatedContext: applyPermissionUpdate(context, permissionUpdate),
    permissionUpdate,
  }
}
