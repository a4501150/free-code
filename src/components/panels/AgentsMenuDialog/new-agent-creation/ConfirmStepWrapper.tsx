/**
 * Host-agnostic confirm step of the create-agent wizard: saves the
 * finalized agent to disk and reports the creation through onAgentCreated
 * so the host can update its agent-definitions state. The REPL host
 * adapter (components/agents/new-agent-creation/wizard-steps/
 * ConfirmStepWrapper.tsx) wires the callback to AppState.
 */

import React, { type ReactNode, useCallback, useState } from 'react'
import type { Tools } from '../../../../Tool.js'
import type { AgentDefinition } from '../../../../tools/AgentTool/loadAgentsDir.js'
import { useWizard } from '../../../wizard/index.js'
import type { AgentWizardData } from '../../../agents/new-agent-creation/types.js'
import { ConfirmStep } from '../../../agents/new-agent-creation/wizard-steps/ConfirmStep.js'
import {
  getAgentCreatedMessage,
  openNewAgentInEditor,
  saveWizardAgentToFile,
} from './agentCreationModel.js'

export type ConfirmStepWrapperDialogProps = {
  tools: Tools
  existingAgents: AgentDefinition[]
  onComplete: (message: string) => void
  /**
   * Host-side write-back invoked with the wizard's finalized agent after
   * its file has been saved: the host appends the agent to its
   * agent-definitions state.
   */
  onAgentCreated: (agent: AgentDefinition) => void
}

export function ConfirmStepWrapper({
  tools,
  existingAgents,
  onComplete,
  onAgentCreated,
}: ConfirmStepWrapperDialogProps): ReactNode {
  const { wizardData } = useWizard<AgentWizardData>()
  const [saveError, setSaveError] = useState<string | null>(null)

  const saveAgent = useCallback(
    async (openInEditor: boolean): Promise<void> => {
      if (!wizardData?.finalAgent) return

      try {
        const { agent, filePath } = await saveWizardAgentToFile(wizardData)

        onAgentCreated(agent)

        if (openInEditor) {
          await openNewAgentInEditor(filePath)
        }

        onComplete(getAgentCreatedMessage(agent.agentType, openInEditor))
      } catch (err) {
        setSaveError(
          err instanceof Error ? err.message : 'Failed to save agent',
        )
      }
    },
    [wizardData, onComplete, onAgentCreated],
  )

  const handleSave = useCallback(() => saveAgent(false), [saveAgent])

  const handleSaveAndEdit = useCallback(() => saveAgent(true), [saveAgent])

  return (
    <ConfirmStep
      tools={tools}
      existingAgents={existingAgents}
      onSave={handleSave}
      onSaveAndEdit={handleSaveAndEdit}
      error={saveError}
    />
  )
}
