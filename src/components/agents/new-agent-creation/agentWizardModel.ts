import { isAutoMemoryEnabled } from '../../../memdir/paths.js'
import type { Tools } from '../../../Tool.js'
import { getMemoryScopeDisplay } from '../../../tools/AgentTool/agentMemory.js'
import type * as LoadAgentsDirTypes from '../../../tools/AgentTool/loadAgentsDir.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import { getNewRelativeAgentFilePath } from '../agentFileUtils.js'
import { validateAgent, validateAgentType } from '../validateAgent.js'
import type { AgentWizardData } from './types.js'

export function validateWizardAgentType(value: string): string | null {
  return validateAgentType(value)
}

export function getAgentToolsDisplay(toolNames: string[] | undefined): string {
  // undefined means "all tools"
  if (toolNames === undefined) return 'All tools'
  if (toolNames.length === 0) return 'None'
  if (toolNames.length === 1) return toolNames[0] || 'None'
  if (toolNames.length === 2) return toolNames.join(' and ')
  return `${toolNames.slice(0, -1).join(', ')}, and ${toolNames[toolNames.length - 1]}`
}

export function showAgentMemoryRow(): boolean {
  return isAutoMemoryEnabled()
}

export function getAgentMemoryDisplay(
  memory: LoadAgentsDirTypes.CustomAgentDefinition['memory'],
): string {
  return getMemoryScopeDisplay(memory)
}

export function getConfirmStepValidation(
  agent: LoadAgentsDirTypes.CustomAgentDefinition,
  tools: Tools,
  existingAgents: AgentDefinition[],
) {
  return validateAgent(agent, tools, existingAgents)
}

export function getAgentLocationDisplay(
  wizardData: AgentWizardData,
  agentType: string,
): string {
  return getNewRelativeAgentFilePath({
    source: wizardData.location!,
    agentType,
  })
}
