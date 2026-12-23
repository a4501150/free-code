import * as React from 'react'
import { Text } from '../../../ink.js'
import type { PermissionRuleValue } from '../../../utils/permissions/PermissionRule.js'
import { describePermissionRule } from './permissionRuleViewModel.js'

type RuleSubtitleProps = {
  ruleValue: PermissionRuleValue
}

export function PermissionRuleDescription({
  ruleValue,
}: RuleSubtitleProps): React.ReactNode {
  const description = describePermissionRule(ruleValue)
  switch (description?.kind) {
    case 'bash-prefix':
      return (
        <Text dimColor>
          Any Bash command starting with <Text bold>{description.prefix}</Text>
        </Text>
      )
    case 'bash-command':
      return (
        <Text dimColor>
          The Bash command <Text bold>{description.command}</Text>
        </Text>
      )
    case 'bash-any':
      return <Text dimColor>Any Bash command</Text>
    case 'tool-any':
      return (
        <Text dimColor>
          Any use of the <Text bold>{description.toolName}</Text> tool
        </Text>
      )
    default:
      return null
  }
}
