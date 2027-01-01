import {
  type AgentColorName,
  setAgentColor,
} from '../../../tools/AgentTool/agentColorManager.js'
import {
  type AgentDefinition,
  isCustomAgent,
  isPluginAgent,
} from '../../../tools/AgentTool/loadAgentsDir.js'
import { editFileInEditor } from '../../../utils/promptEditor.js'
import {
  getActualAgentFilePath,
  updateAgentFile,
} from '../../agents/agentFileUtils.js'
import { getAgentSourceDisplayName } from '../../agents/utils.js'

/**
 * The edited fields carried by the write-back callback; `undefined` means
 * "leave the stored value as-is" (except `color`, which carries the final
 * computed color, not a delta).
 */
export type AgentEditorChanges = {
  /** Identity of the edited agent — the updater matches on `agentType`. */
  agentType: string
  tools?: string[]
  color?: AgentColorName
}

export type SaveAgentChanges = {
  tools?: string[]
  color?: AgentColorName
}

export function getAgentEditorSourceLabel(agent: AgentDefinition): string {
  return getAgentSourceDisplayName(agent.source)
}

export async function openAgentFileInEditor(
  agent: AgentDefinition,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const filePath = getActualAgentFilePath(agent)
  const result = await editFileInEditor(filePath)

  if (result.error) {
    return { ok: false, message: result.error }
  }
  return {
    ok: true,
    message: `Opened ${agent.agentType} in editor. If you made edits, restart to load the latest version.`,
  }
}

export async function saveAgentChanges({
  agent,
  selectedColor,
  changes,
}: {
  agent: AgentDefinition
  selectedColor: AgentColorName | undefined
  changes: SaveAgentChanges
}): Promise<
  | { changed: false }
  | { changed: false; error: string }
  | { changed: true; changes: AgentEditorChanges }
> {
  const { tools: newTools, color: newColor } = changes
  const finalColor = newColor ?? selectedColor
  const hasToolsChanged = newTools !== undefined
  const hasColorChanged = finalColor !== agent.color

  if (!hasToolsChanged && !hasColorChanged) {
    return { changed: false }
  }

  // Only custom/plugin agents can be edited
  // this is for type safety; the UI shouldn't allow editing otherwise
  if (!isCustomAgent(agent) && !isPluginAgent(agent)) {
    return { changed: false }
  }

  try {
    await updateAgentFile(
      agent,
      agent.whenToUse,
      newTools ?? agent.tools,
      agent.getSystemPrompt(),
      finalColor,
    )

    if (hasColorChanged && finalColor) {
      setAgentColor(agent.agentType, finalColor)
    }

    return {
      changed: true,
      changes: {
        agentType: agent.agentType,
        tools: newTools,
        color: finalColor,
      },
    }
  } catch (err) {
    return {
      changed: false,
      error: err instanceof Error ? err.message : 'Failed to save agent',
    }
  }
}
