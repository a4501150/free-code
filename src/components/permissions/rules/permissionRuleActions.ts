import type { ToolPermissionContext } from '../../../Tool.js'
import { globalConfigFile } from '../../../utils/envUtils.js'
import type {
  PermissionBehavior,
  PermissionRule,
  PermissionRuleValue,
} from '../../../utils/permissions/PermissionRule.js'
import {
  applyPermissionUpdate,
  persistPermissionUpdate,
} from '../../../utils/permissions/PermissionUpdate.js'
import { permissionRuleValueFromString } from '../../../utils/permissions/permissionRuleParser.js'
import {
  detectUnreachableRules,
  type UnreachableRule,
} from '../../../utils/permissions/shadowedRuleDetection.js'
import type { EditableSettingSource } from '../../../utils/settings/constants.js'
import { getRelativeSettingsFilePathForSource } from '../../../utils/settings/settings.js'
import type { OptionWithDescription } from '../../CustomSelect/select.js'

export function parsePermissionRuleInput(
  value: string,
): PermissionRuleValue | null {
  const trimmedValue = value.trim()
  if (trimmedValue.length === 0) {
    return null
  }
  return permissionRuleValueFromString(trimmedValue)
}

export function optionForPermissionSaveDestination(
  saveDestination: EditableSettingSource,
): OptionWithDescription {
  switch (saveDestination) {
    case 'localSettings':
      return {
        label: 'Project settings (local)',
        description: `Saved in ${getRelativeSettingsFilePathForSource('localSettings')}`,
        value: saveDestination,
      }
    case 'projectSettings':
      return {
        label: 'Project settings',
        description: `Checked in at ${getRelativeSettingsFilePathForSource('projectSettings')}`,
        value: saveDestination,
      }
    case 'userSettings':
      return {
        label: 'User settings',
        description: `Saved in ${globalConfigFile()}`,
        value: saveDestination,
      }
  }
}

export type AddPermissionRulesResult = {
  updatedContext: ToolPermissionContext
  rules: PermissionRule[]
  unreachable?: UnreachableRule[]
}

export function addPermissionRulesToDestination({
  initialContext,
  ruleValues,
  ruleBehavior,
  destination,
}: {
  initialContext: ToolPermissionContext
  ruleValues: PermissionRuleValue[]
  ruleBehavior: PermissionBehavior
  destination: EditableSettingSource
}): AddPermissionRulesResult {
  const updatedContext = applyPermissionUpdate(initialContext, {
    type: 'addRules',
    rules: ruleValues,
    behavior: ruleBehavior,
    destination,
  })

  persistPermissionUpdate({
    type: 'addRules',
    rules: ruleValues,
    behavior: ruleBehavior,
    destination,
  })

  const rules: PermissionRule[] = ruleValues.map(ruleValue => ({
    ruleValue,
    ruleBehavior,
    source: destination,
  }))

  const allUnreachable = detectUnreachableRules(updatedContext)

  const newUnreachable = allUnreachable.filter(u =>
    ruleValues.some(
      rv =>
        rv.toolName === u.rule.ruleValue.toolName &&
        rv.ruleContent === u.rule.ruleValue.ruleContent,
    ),
  )

  return {
    updatedContext,
    rules,
    unreachable: newUnreachable.length > 0 ? newUnreachable : undefined,
  }
}

export function removeWorkspaceDirectoryUpdate(
  permissionContext: ToolPermissionContext,
  directoryPath: string,
): ToolPermissionContext {
  return applyPermissionUpdate(permissionContext, {
    type: 'removeDirectories',
    directories: [directoryPath],
    destination: 'session',
  })
}
