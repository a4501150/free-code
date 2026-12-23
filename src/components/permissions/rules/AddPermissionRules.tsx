import * as React from 'react'
import { useCallback } from 'react'
import { Select } from '../../../components/CustomSelect/select.js'
import { Box, Text } from '../../../ink.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import type {
  PermissionBehavior,
  PermissionRule,
  PermissionRuleValue,
} from '../../../utils/permissions/PermissionRule.js'
import { permissionRuleValueToString } from '../../../utils/permissions/permissionRuleParser.js'
import type { UnreachableRule } from '../../../utils/permissions/shadowedRuleDetection.js'
import {
  type EditableSettingSource,
  SOURCES,
} from '../../../utils/settings/constants.js'
import { plural } from '../../../utils/stringUtils.js'
import { Dialog } from '../../design-system/Dialog.js'
import { PermissionRuleDescription } from './PermissionRuleDescription.js'
import {
  addPermissionRulesToDestination,
  optionForPermissionSaveDestination,
} from './permissionRuleActions.js'

export { optionForPermissionSaveDestination } from './permissionRuleActions.js'

type Props = {
  onAddRules: (rules: PermissionRule[], unreachable?: UnreachableRule[]) => void
  onCancel: () => void
  ruleValues: PermissionRuleValue[]
  ruleBehavior: PermissionBehavior
  initialContext: ToolPermissionContext
  setToolPermissionContext: (newContext: ToolPermissionContext) => void
}

export function AddPermissionRules({
  onAddRules,
  onCancel,
  ruleValues,
  ruleBehavior,
  initialContext,
  setToolPermissionContext,
}: Props): React.ReactNode {
  const allOptions = SOURCES.map(optionForPermissionSaveDestination)

  const onSelect = useCallback(
    (selectedValue: string) => {
      if (selectedValue === 'cancel') {
        onCancel()
        return
      } else if ((SOURCES as readonly string[]).includes(selectedValue)) {
        const destination = selectedValue as EditableSettingSource

        const result = addPermissionRulesToDestination({
          initialContext,
          ruleValues,
          ruleBehavior,
          destination,
        })

        setToolPermissionContext(result.updatedContext)
        onAddRules(result.rules, result.unreachable)
      }
    },
    [
      onAddRules,
      onCancel,
      ruleValues,
      ruleBehavior,
      initialContext,
      setToolPermissionContext,
    ],
  )

  const title = `Add ${ruleBehavior} permission ${plural(ruleValues.length, 'rule')}`

  return (
    <Dialog title={title} onCancel={onCancel} color="permission">
      <Box flexDirection="column" paddingX={2}>
        {ruleValues.map(ruleValue => (
          <Box
            flexDirection="column"
            key={permissionRuleValueToString(ruleValue)}
          >
            <Text bold>{permissionRuleValueToString(ruleValue)}</Text>
            <PermissionRuleDescription ruleValue={ruleValue} />
          </Box>
        ))}
      </Box>

      <Box flexDirection="column" marginY={1}>
        <Text>
          {ruleValues.length === 1
            ? 'Where should this rule be saved?'
            : 'Where should these rules be saved?'}
        </Text>
        <Select options={allOptions} onChange={onSelect} />
      </Box>
    </Dialog>
  )
}
