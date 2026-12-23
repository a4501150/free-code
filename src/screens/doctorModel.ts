import { join } from 'path'
import { getClaudeConfigHomeDir } from '../utils/envUtils.js'
import { getProjectConfigPaths } from '../utils/projectConfigPaths.js'
import type { SettingSource } from '../utils/settings/constants.js'
import { getOriginalCwd } from '../bootstrap/state.js'
import type { Tool } from '../Tool.js'
import type { AgentDefinitionsResult } from '../tools/AgentTool/loadAgentsDir.js'
import {
  type ContextWarnings,
  checkContextWarnings,
} from '../utils/doctorContextWarnings.js'
import {
  type DiagnosticInfo,
  getDoctorDiagnostic,
} from '../utils/doctorDiagnostic.js'
import { validateBoundedIntEnvVar } from '../utils/envValidation.js'
import { pathExists } from '../utils/file.js'
import {
  BASH_MAX_OUTPUT_DEFAULT,
  BASH_MAX_OUTPUT_UPPER_LIMIT,
} from '../utils/shell/outputLimits.js'
import {
  TASK_MAX_OUTPUT_DEFAULT,
  TASK_MAX_OUTPUT_UPPER_LIMIT,
} from '../utils/task/outputFormatting.js'

export type { ContextWarnings, DiagnosticInfo }

export type AgentInfo = {
  activeAgents: Array<{
    agentType: string
    source: SettingSource | 'built-in' | 'plugin'
  }>
  userAgentsDir: string
  projectAgentsDir: string
  userDirExists: boolean
  projectDirExists: boolean
  failedFiles?: Array<{ path: string; error: string }>
}

export function getEnvValidationErrors() {
  const envVars = [
    {
      name: 'BASH_MAX_OUTPUT_LENGTH',
      default: BASH_MAX_OUTPUT_DEFAULT,
      upperLimit: BASH_MAX_OUTPUT_UPPER_LIMIT,
    },
    {
      name: 'TASK_MAX_OUTPUT_LENGTH',
      default: TASK_MAX_OUTPUT_DEFAULT,
      upperLimit: TASK_MAX_OUTPUT_UPPER_LIMIT,
    },
  ]
  return envVars
    .map(v => {
      const value = process.env[v.name]
      const result = validateBoundedIntEnvVar(
        v.name,
        value,
        v.default,
        v.upperLimit,
      )
      return { name: v.name, ...result }
    })
    .filter(v => v.status !== 'valid')
}

export async function loadAgentInfo(
  agentDefinitions: AgentDefinitionsResult,
): Promise<AgentInfo> {
  const userAgentsDir = join(getClaudeConfigHomeDir(), 'agents')
  const projectAgentsDirs = getProjectConfigPaths(getOriginalCwd(), 'agents')
  const projectAgentsDir = projectAgentsDirs[projectAgentsDirs.length - 1]!

  const { activeAgents, allAgents, failedFiles } = agentDefinitions

  const [userDirExists, projectDirExistsList] = await Promise.all([
    pathExists(userAgentsDir),
    Promise.all(projectAgentsDirs.map(pathExists)),
  ])
  const projectDirExists = projectDirExistsList.some(Boolean)

  return {
    activeAgents: activeAgents.map(a => ({
      agentType: a.agentType,
      source: a.source,
    })),
    userAgentsDir,
    projectAgentsDir,
    userDirExists,
    projectDirExists,
    failedFiles,
  }
}

export async function loadContextWarnings({
  tools,
  agentDefinitions,
  getToolPermissionContext,
}: {
  tools: Tool[]
  agentDefinitions: AgentDefinitionsResult
  getToolPermissionContext: () => Promise<
    import('../Tool.js').ToolPermissionContext
  >
}): Promise<ContextWarnings> {
  return checkContextWarnings(
    tools,
    {
      activeAgents: agentDefinitions.activeAgents,
      allAgents: agentDefinitions.allAgents,
      failedFiles: agentDefinitions.failedFiles,
    },
    getToolPermissionContext,
  )
}

export function filterErrorsExcludingMcp<
  T extends { mcpErrorMetadata?: unknown },
>(errors: T[]): T[] {
  return errors.filter(error => error.mcpErrorMetadata === undefined)
}
