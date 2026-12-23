import * as React from 'react'
import { Box, Text } from '../ink.js'
import { useCompactWarningSuppression } from '../services/compact/compactWarningHook.js'
import { getTokenWarningDisplay } from './tokenWarningModel.js'

type Props = {
  tokenUsage: number
  model: string
}

export function TokenWarning({ tokenUsage, model }: Props): React.ReactNode {
  const suppressWarning = useCompactWarningSuppression()
  const display = getTokenWarningDisplay({ tokenUsage, model, suppressWarning })

  if (display.kind === 'hidden') {
    return null
  }

  return (
    <Box flexDirection="row">
      {display.kind === 'auto-compact' ? (
        <Text dimColor wrap="truncate">
          {display.label}
        </Text>
      ) : (
        <Text color={display.color} wrap="truncate">
          {`Context low (${display.percentLeft}% remaining) \u00b7 Run /compact to compact & continue`}
        </Text>
      )}
    </Box>
  )
}
