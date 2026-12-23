import type { Command } from '../../../commands.js'
import { getOauthConfig } from '../../../constants/oauth.js'
import { setClipboard } from '../../../ink/termio/osc.js'
import {
  AuthenticationCancelledError,
  performMCPOAuthFlow,
  revokeServerTokens,
} from '../../../services/mcp/auth.js'
import { clearServerCache } from '../../../services/mcp/client.js'
import { getMcpConfigByName } from '../../../services/mcp/config.js'
import type { McpActions } from '../../../services/mcp/mcpActions.js'
import type {
  ConfigScope,
  MCPServerConnection,
  ServerResource,
} from '../../../services/mcp/types.js'
import {
  describeMcpConfigFilePath,
  filterMcpPromptsByServer,
} from '../../../services/mcp/utils.js'
import type { Tool } from '../../../Tool.js'
import { getOauthAccountInfo } from '../../../utils/auth.js'
import { getEntrypoint } from '../../../utils/entrypoint.js'
import { errorMessage } from '../../../utils/errors.js'
import { logMCPDebug } from '../../../utils/log.js'
import { capitalize } from '../../../utils/stringUtils.js'
import type {
  ClaudeAIServerInfo,
  HTTPServerInfo,
  SSEServerInfo,
  StdioServerInfo,
} from '../../mcp/types.js'
import {
  handleReconnectError,
  handleReconnectResult,
} from '../../mcp/utils/reconnectHelpers.js'

export type RemoteServerInfo =
  | SSEServerInfo
  | HTTPServerInfo
  | ClaudeAIServerInfo

export function countServerPrompts(
  commands: Command[],
  serverName: string,
): number {
  return filterMcpPromptsByServer(commands, serverName).length
}

export function getStdioServerConfigLocationLabel(serverName: string): string {
  return describeMcpConfigFilePath(
    getMcpConfigByName(serverName)?.scope ?? 'dynamic',
  )
}

export function formatReconnectResultMessage(
  result: {
    client: MCPServerConnection
    tools: Tool[]
    commands: Command[]
    resources?: ServerResource[]
  },
  serverName: string,
): string {
  return handleReconnectResult(result, serverName).message
}

export type McpServerStatusKind =
  | 'disabled'
  | 'connected'
  | 'pending'
  | 'needs-auth'
  | 'failed'

export function getMcpServerStatusKind(
  client: MCPServerConnection,
): McpServerStatusKind {
  switch (client.type) {
    case 'disabled':
      return 'disabled'
    case 'connected':
      return 'connected'
    case 'pending':
      return 'pending'
    case 'needs-auth':
      return 'needs-auth'
    default:
      return 'failed'
  }
}

export async function toggleMcpServerEnabled({
  server,
  onToggleEnabled,
  onCancel,
  onComplete,
}: {
  server: { name: string; client: MCPServerConnection }
  onToggleEnabled: McpActions['toggleMcpServer']
  onCancel: () => void
  onComplete?: (result?: string) => void
}): Promise<void> {
  const wasEnabled = server.client.type !== 'disabled'
  try {
    await onToggleEnabled(server.name)
    onCancel()
  } catch (err) {
    const action = wasEnabled ? 'disable' : 'enable'
    onComplete?.(
      `Failed to ${action} MCP server '${server.name}': ${errorMessage(err)}`,
    )
  }
}

export type StdioMenuOptionValue =
  | 'tools'
  | 'reconnectMcpServer'
  | 'toggle-enabled'
  | 'back'

export function buildStdioServerMenuOptions(
  server: StdioServerInfo,
  serverToolsCount: number,
): Array<{ label: string; value: StdioMenuOptionValue }> {
  const menuOptions: Array<{ label: string; value: StdioMenuOptionValue }> = []

  if (server.client.type !== 'disabled' && serverToolsCount > 0) {
    menuOptions.push({
      label: 'View tools',
      value: 'tools',
    })
  }

  if (server.client.type !== 'disabled') {
    menuOptions.push({
      label: 'Reconnect',
      value: 'reconnectMcpServer',
    })
  }

  menuOptions.push({
    label: server.client.type !== 'disabled' ? 'Disable' : 'Enable',
    value: 'toggle-enabled',
  })

  if (menuOptions.length === 0) {
    menuOptions.push({
      label: 'Back',
      value: 'back',
    })
  }

  return menuOptions
}

export function isRemoteServerEffectivelyAuthenticated(
  server: RemoteServerInfo,
  serverToolsCount: number,
): boolean {
  return (
    server.isAuthenticated ||
    (server.client.type === 'connected' && serverToolsCount > 0)
  )
}

export type RemoteMenuOptionValue =
  | 'toggle-enabled'
  | 'tools'
  | 'claudeai-clear-auth'
  | 'claudeai-auth'
  | 'reauth'
  | 'clear-auth'
  | 'auth'
  | 'reconnectMcpServer'
  | 'back'

export function buildRemoteServerMenuOptions(
  server: RemoteServerInfo,
  isEffectivelyAuthenticated: boolean,
  serverToolsCount: number,
): Array<{ label: string; value: RemoteMenuOptionValue }> {
  const menuOptions: Array<{ label: string; value: RemoteMenuOptionValue }> = []

  if (server.client.type === 'disabled') {
    menuOptions.push({
      label: 'Enable',
      value: 'toggle-enabled',
    })
  }

  if (server.client.type === 'connected' && serverToolsCount > 0) {
    menuOptions.push({
      label: 'View tools',
      value: 'tools',
    })
  }

  if (server.config.type === 'claudeai-proxy') {
    if (server.client.type === 'connected') {
      menuOptions.push({
        label: 'Clear authentication',
        value: 'claudeai-clear-auth',
      })
    } else if (server.client.type !== 'disabled') {
      menuOptions.push({
        label: 'Authenticate',
        value: 'claudeai-auth',
      })
    }
  } else {
    if (isEffectivelyAuthenticated) {
      menuOptions.push({
        label: 'Re-authenticate',
        value: 'reauth',
      })
      menuOptions.push({
        label: 'Clear authentication',
        value: 'clear-auth',
      })
    }

    if (!isEffectivelyAuthenticated) {
      menuOptions.push({
        label: 'Authenticate',
        value: 'auth',
      })
    }
  }

  if (server.client.type !== 'disabled') {
    if (server.client.type !== 'needs-auth') {
      menuOptions.push({
        label: 'Reconnect',
        value: 'reconnectMcpServer',
      })
    }
    menuOptions.push({
      label: 'Disable',
      value: 'toggle-enabled',
    })
  }

  if (menuOptions.length === 0) {
    menuOptions.push({
      label: 'Back',
      value: 'back',
    })
  }

  return menuOptions
}

export function getRemoteAuthenticationCopy(server: RemoteServerInfo): string {
  return server.config.type !== 'claudeai-proxy' && server.config.oauth?.xaa
    ? ' Authenticating via your identity provider'
    : ' A browser window will open for authentication'
}

export function getClaudeAIConnectorsUrl(): string {
  return `${getOauthConfig().CLAUDE_AI_ORIGIN}/settings/connectors`
}

export function buildClaudeAIAuthUrl(server: RemoteServerInfo): string {
  const claudeAiBaseUrl = getOauthConfig().CLAUDE_AI_ORIGIN
  const accountInfo = getOauthAccountInfo()
  const orgUuid = accountInfo?.organizationUuid

  if (orgUuid && server.config.type === 'claudeai-proxy' && server.config.id) {
    const serverId = server.config.id.startsWith('mcprs')
      ? 'mcpsrv' + server.config.id.slice(5)
      : server.config.id
    const productSurface = encodeURIComponent(getEntrypoint() || 'cli')
    return `${claudeAiBaseUrl}/api/organizations/${orgUuid}/mcp/start-auth/${serverId}?product_surface=${productSurface}`
  }
  return `${claudeAiBaseUrl}/settings/connectors`
}

export function writeTerminalOutput(raw: string): void {
  process.stdout.write(raw)
}

export async function reconnectAfterClaudeAIAuth({
  serverName,
  onReconnect,
}: {
  serverName: string
  onReconnect: McpActions['reconnectMcpServer']
}): Promise<string> {
  try {
    const result = await onReconnect(serverName)
    const success = result.client.type === 'connected'
    if (success) {
      return `Authentication successful. Connected to ${serverName}.`
    } else if (result.client.type === 'needs-auth') {
      return 'Authentication successful, but server still requires authentication. You may need to manually restart Free Code.'
    } else {
      return 'Authentication successful, but server reconnection failed. You may need to manually restart Free Code for the changes to take effect.'
    }
  } catch (err) {
    return handleReconnectError(err, serverName)
  }
}

export async function clearClaudeAIServerAuth(
  server: RemoteServerInfo,
): Promise<void> {
  await clearServerCache(server.name, {
    ...server.config,
    scope: server.scope,
  })
}

export type RemoteAuthOutcome =
  | { kind: 'complete'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'cancelled' }

export async function authenticateRemoteServer({
  server,
  signal,
  serverToolsCount,
  onAuthorizationUrl,
  onWaitingForCallback,
  onReconnect,
}: {
  server: RemoteServerInfo
  signal: AbortSignal
  serverToolsCount: number
  onAuthorizationUrl: (url: string) => void
  onWaitingForCallback: (submit: (url: string) => void) => void
  onReconnect: McpActions['reconnectMcpServer']
}): Promise<RemoteAuthOutcome> {
  if (server.config.type === 'claudeai-proxy') {
    return { kind: 'cancelled' }
  }

  const isEffectivelyAuthenticated = isRemoteServerEffectivelyAuthenticated(
    server,
    serverToolsCount,
  )

  try {
    // Revoke existing tokens if re-authenticating, but preserve step-up
    // auth state so the next OAuth flow can reuse cached scope/discovery.
    if (server.isAuthenticated && server.config) {
      await revokeServerTokens(server.name, server.config, {
        preserveStepUpState: true,
      })
    }

    if (server.config) {
      await performMCPOAuthFlow(
        server.name,
        server.config,
        onAuthorizationUrl,
        signal,
        {
          onWaitingForCallback: submit => {
            onWaitingForCallback(submit)
          },
        },
      )

      const result = await onReconnect(server.name)

      if (result.client.type === 'connected') {
        const message = isEffectivelyAuthenticated
          ? `Authentication successful. Reconnected to ${server.name}.`
          : `Authentication successful. Connected to ${server.name}.`
        return { kind: 'complete', message }
      } else if (result.client.type === 'needs-auth') {
        return {
          kind: 'complete',
          message:
            'Authentication successful, but server still requires authentication. You may need to manually restart Free Code.',
        }
      } else {
        logMCPDebug(server.name, `Reconnection failed after authentication`)
        return {
          kind: 'complete',
          message:
            'Authentication successful, but server reconnection failed. You may need to manually restart Free Code for the changes to take effect.',
        }
      }
    }

    return { kind: 'cancelled' }
  } catch (err) {
    if (
      err instanceof Error &&
      !(err instanceof AuthenticationCancelledError)
    ) {
      return { kind: 'error', message: err.message }
    }
    return { kind: 'cancelled' }
  }
}

export async function clearRemoteServerAuth(
  server: RemoteServerInfo,
): Promise<boolean> {
  if (server.config.type === 'claudeai-proxy') {
    return false
  }
  if (!server.config) {
    return false
  }
  await revokeServerTokens(server.name, server.config)
  await clearServerCache(server.name, {
    ...server.config,
    scope: server.scope,
  })
  return true
}
