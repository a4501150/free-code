import {
  extractMcpToolDisplayName,
  getMcpDisplayName,
} from '../../../services/mcp/mcpStringUtils.js'
import { filterToolsByServer } from '../../../services/mcp/utils.js'
import type { Tool } from '../../../Tool.js'
import type { ServerInfo } from '../../mcp/types.js'

export type McpToolListOption = {
  label: string
  value: string
  description?: string
  descriptionColor?: 'error' | 'success'
}

export function getServerToolsForView(
  server: ServerInfo,
  tools: Tool[],
): Tool[] {
  if (server.client.type !== 'connected') return []
  return filterToolsByServer(tools, server.name)
}

export function buildMcpToolListOptions(
  server: ServerInfo,
  serverTools: Tool[],
): McpToolListOption[] {
  return serverTools.map((tool, index) => {
    const toolName = getMcpDisplayName(tool.name, server.name)
    const fullDisplayName = tool.userFacingName
      ? tool.userFacingName({})
      : toolName
    const displayName = extractMcpToolDisplayName(fullDisplayName)

    const isReadOnly = tool.isReadOnly?.({}) ?? false
    const isDestructive = tool.isDestructive?.({}) ?? false
    const isOpenWorld = tool.isOpenWorld?.({}) ?? false

    const annotations = []
    if (isReadOnly) annotations.push('read-only')
    if (isDestructive) annotations.push('destructive')
    if (isOpenWorld) annotations.push('open-world')

    return {
      label: displayName,
      value: index.toString(),
      description: annotations.length > 0 ? annotations.join(', ') : undefined,
      descriptionColor: isDestructive
        ? ('error' as const)
        : isReadOnly
          ? ('success' as const)
          : undefined,
    }
  })
}
