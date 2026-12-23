import { homedir } from 'os'
import { setSessionTrustAccepted } from '../../bootstrap/state.js'
import type { Command } from '../../commands.js'
import { getMcpConfigsByScope } from '../../services/mcp/config.js'
import { BASH_TOOL_NAME } from '../../tools/BashTool/toolName.js'
import {
  checkHasTrustDialogAccepted,
  saveCurrentProjectConfig,
} from '../../utils/config.js'
import { getCwd } from '../../utils/cwd.js'
import { getFsImplementation } from '../../utils/fsOperations.js'
import { gracefulShutdownSync } from '../../utils/gracefulShutdown.js'
import {
  getApiKeyHelperSources,
  getAwsCommandsSources,
  getBashPermissionSources,
  getDangerousEnvVarsSources,
  getGcpCommandsSources,
  getHooksSources,
  getOtelHeadersHelperSources,
} from './utils.js'

export type TrustRiskFactors = {
  hasMcpServers: boolean
  hasHooks: boolean
  hasAnyBashExecution: boolean
  hasApiKeyHelper: boolean
  hasAwsCommands: boolean
  hasGcpCommands: boolean
  hasOtelHeadersHelper: boolean
  hasDangerousEnvVars: boolean
}

export type TrustDialogModel = {
  hasTrustDialogAccepted: boolean
  cwd: string
  riskFactors: TrustRiskFactors
}

function hasBashTool(allowedTools: readonly string[] | undefined): boolean {
  return (
    allowedTools?.some(
      (tool: string) =>
        tool === BASH_TOOL_NAME || tool.startsWith(BASH_TOOL_NAME + '('),
    ) ?? false
  )
}

export function buildTrustDialogModel(commands?: Command[]): TrustDialogModel {
  const { servers: projectServers } = getMcpConfigsByScope('project')

  // In all cases, we generally check only the project-level and
  // project-local-level settings, which we assume that users do not configure
  // directly compared to user-level settings.
  const hasMcpServers = Object.keys(projectServers).length > 0
  const hooksSettingSources = getHooksSources()
  const hasHooks = hooksSettingSources.length > 0
  const bashSettingSources = getBashPermissionSources()
  const apiKeyHelperSources = getApiKeyHelperSources()
  const hasApiKeyHelper = apiKeyHelperSources.length > 0
  const awsCommandsSources = getAwsCommandsSources()
  const hasAwsCommands = awsCommandsSources.length > 0
  const gcpCommandsSources = getGcpCommandsSources()
  const hasGcpCommands = gcpCommandsSources.length > 0
  const otelHeadersHelperSources = getOtelHeadersHelperSources()
  const hasOtelHeadersHelper = otelHeadersHelperSources.length > 0
  const dangerousEnvVarsSources = getDangerousEnvVarsSources()
  const hasDangerousEnvVars = dangerousEnvVarsSources.length > 0

  const hasSlashCommandBash =
    commands?.some(
      command =>
        command.type === 'prompt' &&
        command.loadedFrom === 'commands_DEPRECATED' &&
        (command.source === 'projectSettings' ||
          command.source === 'localSettings') &&
        hasBashTool(command.allowedTools),
    ) ?? false

  const hasSkillsBash =
    commands?.some(
      command =>
        command.type === 'prompt' &&
        (command.loadedFrom === 'skills' || command.loadedFrom === 'plugin') &&
        (command.source === 'projectSettings' ||
          command.source === 'localSettings' ||
          command.source === 'plugin') &&
        hasBashTool(command.allowedTools),
    ) ?? false

  const hasAnyBashExecution =
    bashSettingSources.length > 0 || hasSlashCommandBash || hasSkillsBash

  return {
    hasTrustDialogAccepted: checkHasTrustDialogAccepted(),
    cwd: getFsImplementation().cwd(),
    riskFactors: {
      hasMcpServers,
      hasHooks,
      hasAnyBashExecution,
      hasApiKeyHelper,
      hasAwsCommands,
      hasGcpCommands,
      hasOtelHeadersHelper,
      hasDangerousEnvVars,
    },
  }
}

export function acceptWorkspaceTrust(): void {
  const isHomeDir = homedir() === getCwd()

  if (isHomeDir) {
    // For home directory, store trust in session memory only (not persisted to disk)
    // This allows hooks and other trust-requiring features to work during this session
    // while preserving the security intent of not permanently trusting home dir
    setSessionTrustAccepted(true)
  } else {
    saveCurrentProjectConfig(current => ({
      ...current,
      hasTrustDialogAccepted: true,
    }))
  }

  // Do NOT write MCP server settings here. handleMcpjsonServerApprovals in
  // interactiveHelpers.tsx runs right after this dialog and shows the per-server approval
  // UI. Writing enabledMcpjsonServers/enableAllProjectMcpServers here would
  // mark every server 'approved' and silently skip that dialog.
}

export function shutdownTrustDialog(code: 0 | 1): void {
  gracefulShutdownSync(code)
}
