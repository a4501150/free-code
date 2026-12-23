import * as React from 'react'
import type { LocalJSXCommandContext } from '../../commands.js'
import { Box, Text } from '../../ink.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import { renderToString } from '../../utils/staticRender.js'
import {
  enterPlanMode,
  getPlanEditorName,
  getPlanSnapshot,
  openPlanInEditor,
} from './planCommandModel.js'

function PlanDisplay({
  planContent,
  planPath,
  editorName,
}: {
  planContent: string
  planPath: string
  editorName: string | undefined
}): React.ReactNode {
  return (
    <Box flexDirection="column">
      <Text bold>Current Plan</Text>
      <Text dimColor>{planPath}</Text>
      <Box marginTop={1}>
        <Text>{planContent}</Text>
      </Box>
      {editorName && (
        <Box marginTop={1}>
          <Text dimColor>&quot;/plan open&quot;</Text>
          <Text dimColor> to edit this plan in </Text>
          <Text bold dimColor>
            {editorName}
          </Text>
        </Box>
      )}
    </Box>
  )
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: LocalJSXCommandContext,
  args: string,
): Promise<React.ReactNode> {
  const { getAppState, setAppState } = context
  const appState = getAppState()
  const currentMode = appState.toolPermissionContext.mode

  if (currentMode !== 'plan') {
    enterPlanMode(getAppState, setAppState)
    const description = args.trim()
    if (description && description !== 'open') {
      onDone('Enabled plan mode', { shouldQuery: true })
    } else {
      onDone('Enabled plan mode')
    }
    return null
  }

  const { planContent, planPath } = getPlanSnapshot()

  if (!planContent) {
    onDone('Already in plan mode. No plan written yet.')
    return null
  }

  const argList = args.trim().split(/\s+/)
  if (argList[0] === 'open') {
    const result = await openPlanInEditor(planPath)
    onDone(result.message)
    return null
  }

  const display = (
    <PlanDisplay
      planContent={planContent}
      planPath={planPath}
      editorName={getPlanEditorName()}
    />
  )

  // Render to string and pass to onDone like local commands do
  const output = await renderToString(display)
  onDone(output)
  return null
}
