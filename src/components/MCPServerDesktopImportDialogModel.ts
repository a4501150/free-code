import { addMcpConfig, getAllMcpConfigs } from '../services/mcp/config.js'
import type {
  ConfigScope,
  McpServerConfig,
  ScopedMcpServerConfig,
} from '../services/mcp/types.js'

export async function loadExistingMcpServerConfigs(): Promise<
  Record<string, ScopedMcpServerConfig>
> {
  const { servers } = await getAllMcpConfigs()
  return servers
}

export function findMcpServerCollisions(
  serverNames: readonly string[],
  existingServers: Record<string, ScopedMcpServerConfig>,
): string[] {
  return serverNames.filter(name => existingServers[name] !== undefined)
}

export function resolveImportedServerName(
  serverName: string,
  existingServers: Record<string, ScopedMcpServerConfig>,
): string {
  if (existingServers[serverName] === undefined) {
    return serverName
  }
  let counter = 1
  while (existingServers[`${serverName}_${counter}`] !== undefined) {
    counter++
  }
  return `${serverName}_${counter}`
}

export async function importMcpServers({
  servers,
  selectedServers,
  scope,
  existingServers,
}: {
  servers: Record<string, McpServerConfig>
  selectedServers: readonly string[]
  scope: ConfigScope
  existingServers: Record<string, ScopedMcpServerConfig>
}): Promise<number> {
  let importedCount = 0

  for (const serverName of selectedServers) {
    const serverConfig = servers[serverName]
    if (serverConfig) {
      const finalName = resolveImportedServerName(serverName, existingServers)
      await addMcpConfig(finalName, serverConfig, scope)
      importedCount++
    }
  }

  return importedCount
}
