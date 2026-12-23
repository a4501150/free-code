import React, { useCallback, useMemo } from 'react'
import { getOriginalCwd } from '../../../bootstrap/state.js'
import { Box, Text } from '../../../ink.js'
import {
  type PermissionRequestEvent,
  usePermissionRequestLogging,
} from '../hooks.js'
import { PermissionDialog } from '../PermissionDialog.js'
import {
  PermissionPrompt,
  type PermissionPromptOption,
  type ToolAnalyticsContext,
} from '../PermissionPrompt.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import { PermissionRuleExplanation } from '../PermissionRuleExplanation.js'
import {
  buildSkillAllowUpdates,
  getSkillCommandPrefix,
  getSkillPermissionCommandDescription,
  parseSkillToolInput,
} from './skillPermissionModel.js'

type SkillOptionValue = 'yes' | 'yes-exact' | 'yes-prefix' | 'no'

export function SkillPermissionRequest(
  props: PermissionRequestProps,
): React.ReactNode {
  const { toolUseConfirm, onDone, onReject, verbose: _verbose } = props
  const skill = parseSkillToolInput(toolUseConfirm.input)
  const commandDescription = getSkillPermissionCommandDescription(
    toolUseConfirm.permissionResult,
  )

  const permissionEvent = useMemo<PermissionRequestEvent>(
    () => ({
      completion_type: 'tool_use_single',
      language_name: 'none',
    }),
    [],
  )

  usePermissionRequestLogging(toolUseConfirm, permissionEvent)

  const originalCwd = getOriginalCwd()
  const options = useMemo((): PermissionPromptOption<SkillOptionValue>[] => {
    const baseOptions: PermissionPromptOption<SkillOptionValue>[] = [
      {
        label: 'Yes',
        value: 'yes',
        feedbackConfig: { type: 'accept' },
      },
    ]

    const alwaysAllowOptions: PermissionPromptOption<SkillOptionValue>[] = [
      {
        label: (
          <Text>
            Yes, and don&apos;t ask again for <Text bold>{skill}</Text> in{' '}
            <Text bold>{originalCwd}</Text>
          </Text>
        ),
        value: 'yes-exact',
      },
    ]

    const commandPrefix = getSkillCommandPrefix(skill)
    if (commandPrefix) {
      alwaysAllowOptions.push({
        label: (
          <Text>
            Yes, and don&apos;t ask again for{' '}
            <Text bold>{commandPrefix + ':*'}</Text> commands in{' '}
            <Text bold>{originalCwd}</Text>
          </Text>
        ),
        value: 'yes-prefix',
      })
    }

    const noOption: PermissionPromptOption<SkillOptionValue> = {
      label: 'No',
      value: 'no',
      feedbackConfig: { type: 'reject' },
    }

    return [...baseOptions, ...alwaysAllowOptions, noOption]
  }, [skill, originalCwd])

  const toolAnalyticsContext = useMemo(
    (): ToolAnalyticsContext => ({
      toolName: toolUseConfirm.tool.name,
      isMcp: toolUseConfirm.tool.isMcp ?? false,
    }),
    [toolUseConfirm.tool.name, toolUseConfirm.tool.isMcp],
  )

  const handleSelect = useCallback(
    (value: SkillOptionValue, feedback?: string) => {
      switch (value) {
        case 'yes':
          toolUseConfirm.onAllow(toolUseConfirm.input, [], feedback)
          onDone()
          break
        case 'yes-exact': {
          toolUseConfirm.onAllow(
            toolUseConfirm.input,
            buildSkillAllowUpdates(skill, 'exact'),
          )
          onDone()
          break
        }
        case 'yes-prefix': {
          toolUseConfirm.onAllow(
            toolUseConfirm.input,
            buildSkillAllowUpdates(skill, 'prefix'),
          )
          onDone()
          break
        }
        case 'no':
          toolUseConfirm.onReject(feedback)
          onReject()
          onDone()
          break
      }
    },
    [toolUseConfirm, onDone, onReject, skill],
  )

  const handleCancel = useCallback(() => {
    toolUseConfirm.onReject()
    onReject()
    onDone()
  }, [toolUseConfirm, onDone, onReject])

  return (
    <PermissionDialog title={`Use skill "${skill}"?`}>
      <Text>
        Free Code may use instructions, code, or files from this Skill.
      </Text>
      <Box flexDirection="column" paddingX={2} paddingY={1}>
        <Text dimColor>{commandDescription}</Text>
      </Box>

      <Box flexDirection="column">
        <PermissionRuleExplanation
          permissionResult={toolUseConfirm.permissionResult}
          toolType="tool"
        />
        <PermissionPrompt
          options={options}
          onSelect={handleSelect}
          onCancel={handleCancel}
          toolAnalyticsContext={toolAnalyticsContext}
        />
      </Box>
    </PermissionDialog>
  )
}
