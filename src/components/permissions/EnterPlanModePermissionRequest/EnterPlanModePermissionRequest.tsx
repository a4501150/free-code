import React from 'react'
import { Box, Text } from '../../../ink.js'
import { useAppState } from '../../../state/AppState.js'
import { Select } from '../../CustomSelect/index.js'
import { PermissionDialog } from '../PermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import {
  acceptEnterPlanMode,
  rejectEnterPlanMode,
} from './enterPlanModeModel.js'

export function EnterPlanModePermissionRequest({
  toolUseConfirm,
  onDone,
  onReject,
}: PermissionRequestProps): React.ReactNode {
  const toolPermissionContextMode = useAppState(
    s => s.toolPermissionContext.mode,
  )

  function handleResponse(value: 'yes' | 'no'): void {
    if (value === 'yes') {
      acceptEnterPlanMode({
        currentMode: toolPermissionContextMode,
        toolUseConfirm,
        onDone,
      })
    } else {
      rejectEnterPlanMode({ toolUseConfirm, onDone, onReject })
    }
  }

  return (
    <PermissionDialog color="planMode" title="Enter plan mode?">
      <Box flexDirection="column" marginTop={1} paddingX={1}>
        <Text>
          Free Code wants to enter plan mode to explore and design an
          implementation approach.
        </Text>

        <Box marginTop={1} flexDirection="column">
          <Text dimColor>In plan mode, Free Code will:</Text>
          <Text dimColor> · Explore the codebase thoroughly</Text>
          <Text dimColor> · Identify existing patterns</Text>
          <Text dimColor> · Design an implementation strategy</Text>
          <Text dimColor> · Present a plan for your approval</Text>
        </Box>

        <Box marginTop={1}>
          <Text dimColor>
            No code changes will be made until you approve the plan.
          </Text>
        </Box>

        <Box marginTop={1}>
          <Select
            options={[
              { label: 'Yes, enter plan mode', value: 'yes' as const },
              { label: 'No, start implementing now', value: 'no' as const },
            ]}
            onChange={handleResponse}
            onCancel={() => handleResponse('no')}
          />
        </Box>
      </Box>
    </PermissionDialog>
  )
}
