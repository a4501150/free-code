import { ClaudeAuthProvider } from '../../../services/mcp/auth.js'
import type {
  McpClaudeAIProxyServerConfig,
  McpHTTPServerConfig,
  McpSSEServerConfig,
  McpStdioServerConfig,
  MCPServerConnection,
  ServerResource,
} from '../../../services/mcp/types.js'
import {
  extractAgentMcpServers,
  filterToolsByServer,
} from '../../../services/mcp/utils.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import type { Tool } from '../../../Tool.js'
import type { AgentMcpServerInfo, ServerInfo } from '../../mcp/types.js'

export const NO_MCP_SERVERS_MESSAGE =
  'No MCP servers configured. Please run /doctor if this is unexpected. Otherwise, run `claude mcp --help` or visit https://code.claude.com/docs/en/mcp to learn more.'

export function getAgentMcpServers(
  agentDefinitions: AgentDefinition[],
): AgentMcpServerInfo[] {
  return extractAgentMcpServers(agentDefinitions)
}

export function sortMcpClientsForSettings(
  mcpClients: MCPServerConnection[],
): MCPServerConnection[] {
  return mcpClients
    .filter(client => client.name !== 'ide')
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function buildMcpServerInfos(
  filteredClients: MCPServerConnection[],
  mcpTools: Tool[],
): Promise<ServerInfo[]> {
  return Promise.all(
    filteredClients.map(async client => {
      const scope = client.config.scope
      const isSSE = client.config.type === 'sse'
      const isHTTP = client.config.type === 'http'
      const isClaudeAIProxy = client.config.type === 'claudeai-proxy'
      let isAuthenticated: boolean | undefined = undefined

      if (isSSE || isHTTP) {
        const authProvider = new ClaudeAuthProvider(
          client.name,
          client.config as McpSSEServerConfig | McpHTTPServerConfig,
        )
        const tokens = await authProvider.tokens()
        // Server is authenticated if:
        // 1. It has OAuth tokens, OR
        // 2. It's connected and has tools (meaning it's working, regardless of auth method)
        const hasToolsAndConnected =
          client.type === 'connected' &&
          filterToolsByServer(mcpTools, client.name).length > 0
        isAuthenticated = Boolean(tokens) || hasToolsAndConnected
      }

      const baseInfo = {
        name: client.name,
        client,
        scope,
      }

      if (isClaudeAIProxy) {
        return {
          ...baseInfo,
          transport: 'claudeai-proxy' as const,
          isAuthenticated: false,
          config: client.config as McpClaudeAIProxyServerConfig,
        }
      } else if (isSSE) {
        return {
          ...baseInfo,
          transport: 'sse' as const,
          isAuthenticated,
          config: client.config as McpSSEServerConfig,
        }
      } else if (isHTTP) {
        return {
          ...baseInfo,
          transport: 'http' as const,
          isAuthenticated,
          config: client.config as McpHTTPServerConfig,
        }
      } else {
        return {
          ...baseInfo,
          transport: 'stdio' as const,
          config: client.config as McpStdioServerConfig,
        }
      }
    }),
  )
}

export function getMcpServerTools(
  mcpTools: Tool[],
  serverName: string,
): Tool[] {
  return filterToolsByServer(mcpTools, serverName)
}

export function getDefaultMcpServerMenuTab(
  server: ServerInfo,
): 'claude.ai' | 'Claude Code' {
  return server.transport === 'claudeai-proxy' ? 'claude.ai' : 'Claude Code'
}

// Re-exported for callers that only need the type.
export type { ServerResource }
