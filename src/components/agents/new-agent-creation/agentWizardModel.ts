import { editPromptInEditor } from '../../../utils/promptEditor.js'
import { isAbortError } from '../../../utils/errors.js'
import type { ModelName } from '../../../utils/model/model.js'
import { generateAgent } from '../generateAgent.js'
import { isAutoMemoryEnabled } from '../../../memdir/paths.js'
import type { Tools } from '../../../Tool.js'
import { getMemoryScopeDisplay } from '../../../tools/AgentTool/agentMemory.js'
import type * as LoadAgentsDirTypes from '../../../tools/AgentTool/loadAgentsDir.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import { getNewRelativeAgentFilePath } from '../agentFileUtils.js'
import { validateAgent, validateAgentType } from '../validateAgent.js'
import type { AgentWizardData } from './types.js'

export function getAgentToolsDisplay(toolNames: string[] | undefined): string {
  // undefined means "all tools"
  if (toolNames === undefined) return 'All tools'
  if (toolNames.length === 0) return 'None'
  if (toolNames.length === 1) return toolNames[0] || 'None'
  if (toolNames.length === 2) return toolNames.join(' and ')
  return `${toolNames.slice(0, -1).join(', ')}, and ${toolNames[toolNames.length - 1]}`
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

export async function editWizardTextInEditor(
  currentValue: string,
): Promise<string | null> {
  const result = await editPromptInEditor(currentValue)
  return result.content
}

export function validateSystemPromptInput(value: string): string | null {
  return value.trim() ? null : 'System prompt is required'
}

export function validateDescriptionInput(value: string): string | null {
  return value.trim() ? null : 'Description is required'
}

export function validateGenerationPromptInput(value: string): string | null {
  return value.trim() ? null : 'Please describe what the agent should do'
}

export function getAgentWizardResetData(): Partial<AgentWizardData> {
  return {
    generationPrompt: '',
    agentType: '',
    systemPrompt: '',
    whenToUse: '',
    generatedAgent: undefined,
    wasGenerated: false,
  }
}

export function getAgentGenerationErrorMessage(err: unknown): string | null {
  if (isAbortError(err)) {
    return null
  }
  if (
    err instanceof Error &&
    !err.message.includes('No assistant message found')
  ) {
    return err.message || 'Failed to generate agent'
  }
  return null
}
