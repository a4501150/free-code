import chalk from 'chalk'
import type { SettingSource } from 'src/utils/settings/constants.js'
import {
  type ResolvedAgent,
  resolveAgentOverrides,
} from '../../../tools/AgentTool/agentDisplay.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import { toError } from '../../../utils/errors.js'
import { logError } from '../../../utils/log.js'
import { deleteAgentFromFile } from '../../agents/agentFileUtils.js'

type AgentsBySource = Record<
  SettingSource | 'all' | 'built-in' | 'plugin',
  AgentDefinition[]
>

export function groupAgentsBySource(
  allAgents: AgentDefinition[],
): AgentsBySource {
  return {
    'built-in': allAgents.filter(a => a.source === 'built-in'),
    userSettings: allAgents.filter(a => a.source === 'userSettings'),
    projectSettings: allAgents.filter(a => a.source === 'projectSettings'),
    localSettings: allAgents.filter(a => a.source === 'localSettings'),
    flagSettings: allAgents.filter(a => a.source === 'flagSettings'),
    plugin: allAgents.filter(a => a.source === 'plugin'),
    all: allAgents,
  }
}

export function getVisibleAgentsForSource(
  agentsBySource: AgentsBySource,
  source: SettingSource | 'all' | 'built-in' | 'plugin',
): AgentDefinition[] {
  if (source === 'all') {
    return [
      ...agentsBySource['built-in'],
      ...agentsBySource['userSettings'],
      ...agentsBySource['projectSettings'],
      ...agentsBySource['localSettings'],
      ...agentsBySource['flagSettings'],
      ...agentsBySource['plugin'],
    ]
  }
  return agentsBySource[source]
}

export function resolveVisibleAgents(
  agentsToShow: AgentDefinition[],
  activeAgents: AgentDefinition[],
): ResolvedAgent[] {
  return resolveAgentOverrides(agentsToShow, activeAgents)
}

export function findFreshAgent(
  allAgents: AgentDefinition[],
  agent: AgentDefinition,
): AgentDefinition | undefined {
  return allAgents.find(
    a => a.agentType === agent.agentType && a.source === agent.source,
  )
}

export function isAgentEditable(agent: AgentDefinition): boolean {
  return (
    agent.source !== 'built-in' &&
    agent.source !== 'plugin' &&
    agent.source !== 'flagSettings'
  )
}

export function getAgentMenuItems(editable: boolean): Array<{
  label: string
  value: string
}> {
  return [
    { label: 'View agent', value: 'view' },
    ...(editable
      ? [
          { label: 'Edit agent', value: 'edit' },
          { label: 'Delete agent', value: 'delete' },
        ]
      : []),
    { label: 'Back', value: 'back' },
  ]
}

export async function deleteAgent(
  agent: AgentDefinition,
): Promise<{ ok: true } | { ok: false }> {
  try {
    await deleteAgentFromFile(agent)
    return { ok: true }
  } catch (error) {
    logError(toError(error))
    return { ok: false }
  }
}

export function getAgentDeletedChangeMessage(agentType: string): string {
  return `Deleted agent: ${chalk.bold(agentType)}`
}
