import React, { type ReactNode } from 'react'
import { Text } from '../../../ink.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import type { OptionWithDescription } from '../../CustomSelect/select.js'
import {
  type FileOperationType,
  getFilePermissionOptionModel,
  isInClaudeFolder,
  isInGlobalClaudeFolder,
} from './filePermissionOptionsModel.js'

export { type FileOperationType, isInClaudeFolder, isInGlobalClaudeFolder }

export type PermissionOption =
  | { type: 'accept-once' }
  | { type: 'accept-session'; scope?: 'claude-folder' | 'global-claude-folder' }
  | { type: 'reject' }

export type PermissionOptionWithLabel = OptionWithDescription<string> & {
  option: PermissionOption
}

export function getFilePermissionOptions({
  filePath,
  toolPermissionContext,
  operationType = 'write',
  onRejectFeedbackChange,
  onAcceptFeedbackChange,
  yesInputMode = false,
  noInputMode = false,
}: {
  filePath: string
  toolPermissionContext: ToolPermissionContext
  operationType?: FileOperationType
  onRejectFeedbackChange?: (value: string) => void
  onAcceptFeedbackChange?: (value: string) => void
  yesInputMode?: boolean
  noInputMode?: boolean
}): PermissionOptionWithLabel[] {
  const options: PermissionOptionWithLabel[] = []

  if (yesInputMode && onAcceptFeedbackChange) {
    options.push({
      type: 'input',
      label: 'Yes',
      value: 'yes',
      placeholder: 'and tell Free Code what to do next',
      onChange: onAcceptFeedbackChange,
      allowEmptySubmitToCancel: true,
      option: { type: 'accept-once' },
    })
  } else {
    options.push({
      label: 'Yes',
      value: 'yes',
      option: { type: 'accept-once' },
    })
  }

  const { modeCycleShortcut, session } = getFilePermissionOptionModel({
    filePath,
    toolPermissionContext,
    operationType,
  })

  if (session.kind === 'claude-folder') {
    options.push({
      label:
        'Yes, and allow Free Code to edit its own settings for this session',
      value: 'yes-claude-folder',
      option: {
        type: 'accept-session',
        scope: session.scope,
      },
    })
  } else {
    let sessionLabel: ReactNode

    if (session.kind === 'allowed') {
      if (session.operationType === 'read') {
        sessionLabel = 'Yes, during this session'
      } else {
        sessionLabel = (
          <Text>
            Yes, allow all edits during this session{' '}
            <Text bold>({modeCycleShortcut})</Text>
          </Text>
        )
      }
    } else {
      const dirName = session.directoryName
      if (session.operationType === 'read') {
        sessionLabel = (
          <Text>
            Yes, allow reading from <Text bold>{dirName}/</Text> during this
            session
          </Text>
        )
      } else {
        sessionLabel = (
          <Text>
            Yes, allow all edits in <Text bold>{dirName}/</Text> during this
            session <Text bold>({modeCycleShortcut})</Text>
          </Text>
        )
      }
    }

    options.push({
      label: sessionLabel,
      value: 'yes-session',
      option: { type: 'accept-session' },
    })
  }

  if (noInputMode && onRejectFeedbackChange) {
    options.push({
      type: 'input',
      label: 'No',
      value: 'no',
      placeholder: 'and tell Free Code what to do differently',
      onChange: onRejectFeedbackChange,
      allowEmptySubmitToCancel: true,
      option: { type: 'reject' },
    })
  } else {
    options.push({
      label: 'No',
      value: 'no',
      option: { type: 'reject' },
    })
  }

  return options
}
