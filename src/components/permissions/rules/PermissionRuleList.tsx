/**
 * REPL host adapter for the /permissions dialog: reads the tool permission
 * context from AppState, wires the context write-back, and delegates
 * rendering to the host-agnostic panels/PermissionRulesDialog component.
 */

import * as React from 'react'
import { useCallback } from 'react'
import { useAppState, useSetAppState } from 'src/state/AppState.js'
import type { CommandResultDisplay } from '../../../commands.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import type { PermissionRule } from '../../../utils/permissions/PermissionRule.js'
import { persistPermissionUpdate } from '../../../utils/permissions/PermissionUpdate.js'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'
import { deletePermissionRule } from '../../../utils/permissions/permissions.js'
import {
  PermissionRuleList as PermissionRuleListPanel,
  type TabType,
} from '../../panels/PermissionRulesDialog/PermissionRuleList.js'

type Props = {
  onExit: (
    result?: string,
    options?: {
      display?: CommandResultDisplay
      shouldQuery?: boolean
      metaMessages?: string[]
    },
  ) => void
  initialTab?: TabType
  onRetryDenials?: (commands: string[]) => void
}

export function PermissionRuleList({
  onExit,
  initialTab,
  onRetryDenials,
}: Props): React.ReactNode {
  const toolPermissionContext = useAppState(s => s.toolPermissionContext)
  const setAppState = useSetAppState()

  const onToolPermissionContextChange = useCallback(
    (context: ToolPermissionContext): void => {
      setAppState(prev => ({
        ...prev,
        toolPermissionContext: context,
      }))
    },
    [setAppState],
  )

  const onDeleteRule = useCallback(
    (rule: PermissionRule): void => {
      void deletePermissionRule({
        rule,
        initialContext: toolPermissionContext,
        setToolPermissionContext: onToolPermissionContextChange,
      })
    },
    [toolPermissionContext, onToolPermissionContextChange],
  )

  const onPersistPermissionUpdate = useCallback(
    (update: PermissionUpdate): void => {
      persistPermissionUpdate(update)
    },
    [],
  )

  return (
    <PermissionRuleListPanel
      toolPermissionContext={toolPermissionContext}
      onToolPermissionContextChange={onToolPermissionContextChange}
      onDeleteRule={onDeleteRule}
      onPersistPermissionUpdate={onPersistPermissionUpdate}
      onExit={onExit}
      initialTab={initialTab}
      onRetryDenials={onRetryDenials}
    />
  )
}
