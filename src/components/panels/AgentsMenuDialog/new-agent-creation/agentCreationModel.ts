import chalk from 'chalk'
import type { AgentDefinition } from '../../../../tools/AgentTool/loadAgentsDir.js'
import type * as LoadAgentsDirTypes from '../../../../tools/AgentTool/loadAgentsDir.js'
import { editFileInEditor } from '../../../../utils/promptEditor.js'
import {
  getNewAgentFilePath,
  saveAgentToFile,
} from '../../../agents/agentFileUtils.js'
import type { AgentWizardData } from '../../../agents/new-agent-creation/types.js'

export async function saveWizardAgentToFile(
  wizardData: AgentWizardData,
): Promise<{ agent: AgentDefinition; filePath: string }> {
  const finalAgent = wizardData.finalAgent!
  const location = wizardData.location!

  await saveAgentToFile(
    location,
    finalAgent.agentType,
    finalAgent.whenToUse,
    finalAgent.tools,
    (finalAgent as LoadAgentsDirTypes.CustomAgentDefinition).getSystemPrompt(),
    true,
    finalAgent.color,
    finalAgent.model,
    finalAgent.memory,
  )

  const filePath = getNewAgentFilePath({
    source: location,
    agentType: finalAgent.agentType,
  })

  return { agent: finalAgent, filePath }
}

export async function openNewAgentInEditor(filePath: string): Promise<void> {
  await editFileInEditor(filePath)
}

export function getAgentCreatedMessage(
  agentType: string,
  openInEditor: boolean,
): string {
  return openInEditor
    ? `Created agent: ${chalk.bold(agentType)} and opened in editor. ` +
        `If you made edits, restart to load the latest version.`
    : `Created agent: ${chalk.bold(agentType)}`
}
