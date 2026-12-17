import type { Dirent } from 'fs'
import * as fs from 'fs/promises'
import * as path from 'path'
import { getBuiltinPluginDefinition } from '../../../plugins/builtinPlugins.js'
import type {
  MCPServerConnection,
  McpClaudeAIProxyServerConfig,
  McpHTTPServerConfig,
  McpSSEServerConfig,
  McpStdioServerConfig,
} from '../../../services/mcp/types.js'
import { filterToolsByServer } from '../../../services/mcp/utils.js'
import {
  disablePluginOp,
  enablePluginOp,
  getPluginInstallationFromV2,
  isInstallableScope,
  isPluginEnabledAtProjectScope,
  uninstallPluginOp,
  updatePluginOp,
} from '../../../services/plugins/pluginOperations.js'
import type { Tool } from '../../../Tool.js'
import type { LoadedPlugin, PluginError } from '../../../types/plugin.js'
import { count } from '../../../utils/array.js'
import { openBrowser } from '../../../utils/browser.js'
import { logForDebugging } from '../../../utils/debug.js'
import { errorMessage, toError } from '../../../utils/errors.js'
import { logError } from '../../../utils/log.js'
import { clearAllCaches } from '../../../utils/plugins/cacheUtils.js'
import { loadInstalledPluginsV2 } from '../../../utils/plugins/installedPluginsManager.js'
import { getMarketplace } from '../../../utils/plugins/marketplaceManager.js'
import {
  isMcpbSource,
  loadMcpbFile,
  type McpbNeedsConfigResult,
  type UserConfigValues,
} from '../../../utils/plugins/mcpbHandler.js'
import {
  getPluginDataDirSize,
  pluginDataDirPath,
} from '../../../utils/plugins/pluginDirectories.js'
import {
  getFlaggedPlugins,
  markFlaggedPluginsSeen,
  removeFlaggedPlugin,
} from '../../../utils/plugins/pluginFlagging.js'
import { parsePluginIdentifier } from '../../../utils/plugins/pluginIdentifier.js'
import type { PluginScope } from '../../../utils/plugins/schemas.js'
import { loadAllPlugins } from '../../../utils/plugins/pluginLoader.js'
import {
  loadPluginOptions,
  type PluginOptionSchema,
  type PluginOptionValues,
  savePluginOptions,
} from '../../../utils/plugins/pluginOptionsStorage.js'
import { getPluginEditableScopes } from '../../../utils/plugins/pluginStartupCheck.js'
import {
  getSettings_DEPRECATED,
  getSettingsForSource,
  updateSettingsForSource,
} from '../../../utils/settings/settings.js'
import { jsonParse } from '../../../utils/slowOperations.js'
import type {
  ClaudeAIServerInfo,
  HTTPServerInfo,
  SSEServerInfo,
  StdioServerInfo,
} from '../../mcp/types.js'
import type {
  UnifiedInstalledItem,
  UnifiedInstalledItemScope,
} from '../../../commands/plugin/unifiedTypes.js'

export type FlaggedPluginInfo = {
  id: string
  name: string
  marketplace: string
  reason: string
  text: string
  flaggedAt?: string
}

export type FailedPluginInfo = {
  id: string
  name: string
  marketplace: string
  errors: PluginError[]
  scope: UnifiedInstalledItemScope
}

export type MarketplaceInfo = {
  name: string
  installedPlugins: LoadedPlugin[]
  enabledCount?: number
  disabledCount?: number
}

export type PluginState = {
  plugin: LoadedPlugin
  marketplace: string
  scope?: 'user' | 'project' | 'local' | 'builtin'
  pendingEnable?: boolean
  pendingUpdate?: boolean
}

export type PluginOperation = 'enable' | 'disable' | 'update' | 'uninstall'

export type PendingToggleMap = Map<string, 'will-enable' | 'will-disable'>

export type PluginComponentsData = {
  commands?: string | string[] | Record<string, unknown> | null
  agents?: string | string[] | Record<string, unknown> | null
  skills?: string | string[] | Record<string, unknown> | null
  hooks?: unknown
  mcpServers?: unknown
}

export type PluginComponentsLoadResult =
  | { kind: 'loaded'; components: PluginComponentsData | null }
  | { kind: 'error'; message: string }

export type PluginOperationOutcome =
  | { kind: 'error'; message: string }
  | { kind: 'confirm-project-uninstall' }
  | {
      kind: 'confirm-data-cleanup'
      size: { bytes: number; human: string }
    }
  | { kind: 'already-up-to-date'; message: string }
  | { kind: 'plugin-options' }
  | { kind: 'done'; message: string }

export type AutoNavigationTarget =
  | { kind: 'plugin'; plugin: PluginState }
  | { kind: 'failed'; plugin: FailedPluginInfo }
  | { kind: 'not-found' }

export type McpbLoadResult =
  | { kind: 'needs-config'; result: McpbNeedsConfigResult }
  | { kind: 'error'; message: string }

export type McpbSaveResult =
  | { kind: 'saved' }
  | { kind: 'missing-file'; message: string }
  | { kind: 'error'; message: string }

export type McpServerInfoForView =
  | { kind: 'stdio'; server: StdioServerInfo }
  | {
      kind: 'remote'
      server: SSEServerInfo | HTTPServerInfo | ClaudeAIServerInfo
    }
  | { kind: 'unsupported' }

async function getBaseFileNames(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true })
    return entries
      .filter((entry: Dirent) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry: Dirent) => path.basename(entry.name, '.md'))
  } catch (error) {
    const errorMsg = errorMessage(error)
    logForDebugging(
      `Failed to read plugin components from ${dirPath}: ${errorMsg}`,
      { level: 'error' },
    )
    logError(toError(error))
    // Return empty array to allow graceful degradation - plugin details can still be shown
    return []
  }
}

/**
 * Get list of skill directory names from a skills directory
 * Skills are directories containing a SKILL.md file
 */
async function getSkillDirNames(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true })
    const skillNames: string[] = []

    for (const entry of entries) {
      // Symlinks may point to skill directories
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        const skillFilePath = path.join(dirPath, entry.name, 'SKILL.md')
        try {
          const st = await fs.stat(skillFilePath)
          if (st.isFile()) {
            skillNames.push(entry.name)
          }
        } catch {}
      }
    }

    return skillNames
  } catch (error) {
    const errorMsg = errorMessage(error)
    logForDebugging(
      `Failed to read skill directories from ${dirPath}: ${errorMsg}`,
      { level: 'error' },
    )
    logError(toError(error))
    // Return empty array to allow graceful degradation - plugin details can still be shown
    return []
  }
}

export async function loadPluginComponentsData({
  plugin,
  marketplace,
}: {
  plugin: LoadedPlugin
  marketplace: string
}): Promise<PluginComponentsLoadResult> {
  try {
    // Built-in plugins don't have a marketplace entry — read from the
    // registered definition directly.
    if (marketplace === 'builtin') {
      const builtinDef = getBuiltinPluginDefinition(plugin.name)
      if (builtinDef) {
        const skillNames = builtinDef.skills?.map(s => s.name) ?? []
        const hookEvents = builtinDef.hooks ? Object.keys(builtinDef.hooks) : []
        const mcpServerNames = builtinDef.mcpServers
          ? Object.keys(builtinDef.mcpServers)
          : []
        return {
          kind: 'loaded',
          components: {
            commands: null,
            agents: null,
            skills: skillNames.length > 0 ? skillNames : null,
            hooks: hookEvents.length > 0 ? hookEvents : null,
            mcpServers: mcpServerNames.length > 0 ? mcpServerNames : null,
          },
        }
      }
      return {
        kind: 'error',
        message: `Built-in plugin ${plugin.name} not found`,
      }
    }

    const marketplaceData = await getMarketplace(marketplace)
    const pluginEntry = marketplaceData.plugins.find(
      p => p.name === plugin.name,
    )
    if (!pluginEntry) {
      return {
        kind: 'error',
        message: `Plugin ${plugin.name} not found in marketplace`,
      }
    }

    const commandPathList = []
    if (plugin.commandsPath) {
      commandPathList.push(plugin.commandsPath)
    }
    if (plugin.commandsPaths) {
      commandPathList.push(...plugin.commandsPaths)
    }

    const commandList: string[] = []
    for (const commandPath of commandPathList) {
      if (typeof commandPath === 'string') {
        const baseNames = await getBaseFileNames(commandPath)
        commandList.push(...baseNames)
      }
    }

    const agentPathList = []
    if (plugin.agentsPath) {
      agentPathList.push(plugin.agentsPath)
    }
    if (plugin.agentsPaths) {
      agentPathList.push(...plugin.agentsPaths)
    }

    const agentList: string[] = []
    for (const agentPath of agentPathList) {
      if (typeof agentPath === 'string') {
        const baseNames = await getBaseFileNames(agentPath)
        agentList.push(...baseNames)
      }
    }

    const skillPathList = []
    if (plugin.skillsPath) {
      skillPathList.push(plugin.skillsPath)
    }
    if (plugin.skillsPaths) {
      skillPathList.push(...plugin.skillsPaths)
    }

    const skillList: string[] = []
    for (const skillPath of skillPathList) {
      if (typeof skillPath === 'string') {
        const skillDirNames = await getSkillDirNames(skillPath)
        skillList.push(...skillDirNames)
      }
    }

    const hooksList = []
    if (plugin.hooksConfig) {
      hooksList.push(Object.keys(plugin.hooksConfig))
    }
    if (pluginEntry.hooks) {
      hooksList.push(pluginEntry.hooks)
    }

    const mcpServersList = []
    if (plugin.mcpServers) {
      mcpServersList.push(Object.keys(plugin.mcpServers))
    }
    if (pluginEntry.mcpServers) {
      mcpServersList.push(pluginEntry.mcpServers)
    }

    return {
      kind: 'loaded',
      components: {
        commands: commandList.length > 0 ? commandList : null,
        agents: agentList.length > 0 ? agentList : null,
        skills: skillList.length > 0 ? skillList : null,
        hooks: hooksList.length > 0 ? hooksList : null,
        mcpServers: mcpServersList.length > 0 ? mcpServersList : null,
      },
    }
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'Failed to load components',
    }
  }
}

/**
 * Check if a plugin is from a local source and cannot be remotely updated
 * @returns Error message if local, null if remote/updatable
 */
export async function checkIfLocalPlugin(
  pluginName: string,
  marketplaceName: string,
): Promise<string | null> {
  const marketplace = await getMarketplace(marketplaceName)
  const entry = marketplace?.plugins.find(p => p.name === pluginName)

  if (entry && typeof entry.source === 'string') {
    return `Local plugins cannot be updated remotely. To update, modify the source at: ${entry.source}`
  }

  return null
}

export function getPluginEnabledInSettings(pluginId: string): boolean {
  return getSettings_DEPRECATED()?.enabledPlugins?.[pluginId] !== false
}

export function isBuiltinPluginMarketplace(marketplace: string): boolean {
  return marketplace === 'builtin'
}

export function getMcpbPathFromPlugin(plugin: LoadedPlugin): string | null {
  const mcpServersSpec = plugin.manifest.mcpServers

  if (typeof mcpServersSpec === 'string' && isMcpbSource(mcpServersSpec)) {
    return mcpServersSpec
  }
  if (Array.isArray(mcpServersSpec)) {
    for (const spec of mcpServersSpec) {
      if (typeof spec === 'string' && isMcpbSource(spec)) {
        return spec
      }
    }
  }
  return null
}

export async function detectPluginHasMcpb(
  plugin: LoadedPlugin,
): Promise<boolean> {
  const mcpServersSpec = plugin.manifest.mcpServers
  let hasMcpb = false

  if (mcpServersSpec) {
    hasMcpb =
      (typeof mcpServersSpec === 'string' && isMcpbSource(mcpServersSpec)) ||
      (Array.isArray(mcpServersSpec) &&
        mcpServersSpec.some(s => typeof s === 'string' && isMcpbSource(s)))
  }

  // If not in manifest, read raw marketplace.json directly (bypassing schema validation)
  // This works even with old cached marketplaces from before MCPB support
  if (!hasMcpb) {
    try {
      const marketplaceDir = path.join(plugin.path, '..')
      const marketplaceJsonPath = path.join(
        marketplaceDir,
        '.claude-plugin',
        'marketplace.json',
      )

      const content = await fs.readFile(marketplaceJsonPath, 'utf-8')
      const marketplace = jsonParse(content)

      const entry = marketplace.plugins?.find(
        (p: { name: string }) => p.name === plugin.name,
      )

      if (entry?.mcpServers) {
        const spec = entry.mcpServers
        hasMcpb =
          (typeof spec === 'string' && isMcpbSource(spec)) ||
          (Array.isArray(spec) &&
            spec.some((s: unknown) => typeof s === 'string' && isMcpbSource(s)))
      }
    } catch (err) {
      logForDebugging(`Failed to read raw marketplace.json: ${err}`)
    }
  }

  return hasMcpb
}

export async function loadManagePluginsInitialData(): Promise<{
  marketplaces: MarketplaceInfo[]
  pluginStates: PluginState[]
}> {
  const { enabled, disabled } = await loadAllPlugins()
  const mergedSettings = getSettings_DEPRECATED() // Use merged settings to respect all layers

  const allPlugins = [...enabled, ...disabled]

  const pluginsByMarketplace: Record<string, LoadedPlugin[]> = {}
  for (const plugin of allPlugins) {
    const marketplace = plugin.source.split('@')[1] || 'local'
    if (!pluginsByMarketplace[marketplace]) {
      pluginsByMarketplace[marketplace] = []
    }
    pluginsByMarketplace[marketplace]!.push(plugin)
  }

  const marketplaceInfos: MarketplaceInfo[] = []
  for (const [name, plugins] of Object.entries(pluginsByMarketplace)) {
    const enabledCount = count(plugins, p => {
      const pluginId = `${p.name}@${name}`
      return mergedSettings?.enabledPlugins?.[pluginId] !== false
    })
    const disabledCount = plugins.length - enabledCount

    marketplaceInfos.push({
      name,
      installedPlugins: plugins,
      enabledCount,
      disabledCount,
    })
  }

  // Sort marketplaces: claude-plugin-directory first, then alphabetically
  marketplaceInfos.sort((a, b) => {
    if (a.name === 'claude-plugin-directory') return -1
    if (b.name === 'claude-plugin-directory') return 1
    return a.name.localeCompare(b.name)
  })

  const allStates: PluginState[] = []
  for (const marketplace of marketplaceInfos) {
    for (const plugin of marketplace.installedPlugins) {
      const pluginId = `${plugin.name}@${marketplace.name}`
      // Built-in plugins don't have V2 install entries — skip the lookup.
      const scope = plugin.isBuiltin
        ? 'builtin'
        : getPluginInstallationFromV2(pluginId).scope

      allStates.push({
        plugin,
        marketplace: marketplace.name,
        scope,
        pendingEnable: undefined,
        pendingUpdate: false,
      })
    }
  }

  return { marketplaces: marketplaceInfos, pluginStates: allStates }
}

export function resolveAutoNavigationTarget({
  targetPlugin,
  targetMarketplace,
  marketplaces,
  unifiedItems,
}: {
  targetPlugin: string
  targetMarketplace?: string
  marketplaces: MarketplaceInfo[]
  unifiedItems: UnifiedInstalledItem[]
}): AutoNavigationTarget {
  // targetPlugin may be `name` or `name@marketplace` (parseArgs passes the
  // raw arg through). Parse it so p.name matching works either way.
  const { name: targetName, marketplace: targetMktFromId } =
    parsePluginIdentifier(targetPlugin)
  const effectiveTargetMarketplace = targetMarketplace ?? targetMktFromId

  const marketplacesToSearch = effectiveTargetMarketplace
    ? marketplaces.filter(m => m.name === effectiveTargetMarketplace)
    : marketplaces

  for (const marketplace of marketplacesToSearch) {
    const plugin = marketplace.installedPlugins.find(p => p.name === targetName)
    if (plugin) {
      // Get scope from V2 data for proper operation handling
      const pluginId = `${plugin.name}@${marketplace.name}`
      const { scope } = getPluginInstallationFromV2(pluginId)

      return {
        kind: 'plugin',
        plugin: {
          plugin,
          marketplace: marketplace.name,
          scope,
          pendingEnable: undefined,
          pendingUpdate: false,
        },
      }
    }
  }

  const failedItem = unifiedItems.find(
    item => item.type === 'failed-plugin' && item.name === targetName,
  )
  if (failedItem && failedItem.type === 'failed-plugin') {
    return {
      kind: 'failed',
      plugin: {
        id: failedItem.id,
        name: failedItem.name,
        marketplace: failedItem.marketplace,
        errors: failedItem.errors,
        scope: failedItem.scope,
      },
    }
  }

  return { kind: 'not-found' }
}

function getMcpStatus(
  client: MCPServerConnection,
): 'connected' | 'disabled' | 'pending' | 'needs-auth' | 'failed' {
  if (client.type === 'connected') return 'connected'
  if (client.type === 'disabled') return 'disabled'
  if (client.type === 'pending') return 'pending'
  if (client.type === 'needs-auth') return 'needs-auth'
  return 'failed'
}

export function getUnifiedInstalledItems({
  pluginStates,
  mcpClients,
  pluginErrors,
  pendingToggles,
  flaggedPlugins,
}: {
  pluginStates: PluginState[]
  mcpClients: MCPServerConnection[]
  pluginErrors: PluginError[]
  pendingToggles: PendingToggleMap
  flaggedPlugins: ReturnType<typeof getFlaggedPlugins>
}): UnifiedInstalledItem[] {
  const mergedSettings = getSettings_DEPRECATED()

  // Build map of plugin name -> child MCPs
  // Plugin MCPs have names like "plugin:pluginName:serverName"
  const pluginMcpMap = new Map<
    string,
    Array<{ displayName: string; client: MCPServerConnection }>
  >()
  for (const client of mcpClients) {
    if (client.name.startsWith('plugin:')) {
      const parts = client.name.split(':')
      if (parts.length >= 3) {
        const pluginName = parts[1]!
        const serverName = parts.slice(2).join(':')
        const existing = pluginMcpMap.get(pluginName) || []
        existing.push({ displayName: serverName, client })
        pluginMcpMap.set(pluginName, existing)
      }
    }
  }

  type PluginWithChildren = {
    item: UnifiedInstalledItem & { type: 'plugin' }
    originalScope: 'user' | 'project' | 'local' | 'builtin'
    childMcps: Array<{ displayName: string; client: MCPServerConnection }>
  }
  const pluginsWithChildren: PluginWithChildren[] = []

  for (const state of pluginStates) {
    const pluginId = `${state.plugin.name}@${state.marketplace}`
    const isEnabled = mergedSettings?.enabledPlugins?.[pluginId] !== false
    const errors = pluginErrors.filter(
      e =>
        ('plugin' in e && e.plugin === state.plugin.name) ||
        e.source === pluginId ||
        e.source.startsWith(`${state.plugin.name}@`),
    )

    // Built-in plugins use 'builtin' scope; others look up from V2 data.
    const originalScope = state.plugin.isBuiltin
      ? 'builtin'
      : state.scope || 'user'

    pluginsWithChildren.push({
      item: {
        type: 'plugin',
        id: pluginId,
        name: state.plugin.name,
        description: state.plugin.manifest.description,
        marketplace: state.marketplace,
        scope: originalScope,
        isEnabled,
        errorCount: errors.length,
        errors,
        plugin: state.plugin,
        pendingEnable: state.pendingEnable,
        pendingUpdate: state.pendingUpdate,
        pendingToggle: pendingToggles.get(pluginId),
      },
      originalScope,
      childMcps: pluginMcpMap.get(state.plugin.name) || [],
    })
  }

  // Find orphan errors (errors for plugins that failed to load entirely)
  const matchedPluginIds = new Set(
    pluginsWithChildren.map(({ item }) => item.id),
  )
  const matchedPluginNames = new Set(
    pluginsWithChildren.map(({ item }) => item.name),
  )
  const orphanErrorsBySource = new Map<string, typeof pluginErrors>()
  for (const error of pluginErrors) {
    if (
      matchedPluginIds.has(error.source) ||
      ('plugin' in error &&
        typeof error.plugin === 'string' &&
        matchedPluginNames.has(error.plugin))
    ) {
      continue
    }
    const existing = orphanErrorsBySource.get(error.source) || []
    existing.push(error)
    orphanErrorsBySource.set(error.source, existing)
  }
  const pluginScopes = getPluginEditableScopes()
  const failedPluginItems: UnifiedInstalledItem[] = []
  for (const [pluginId, errors] of orphanErrorsBySource) {
    // Skip plugins that are already shown in the flagged section
    if (pluginId in flaggedPlugins) continue
    const parsed = parsePluginIdentifier(pluginId)
    const pluginName = parsed.name || pluginId
    const marketplace = parsed.marketplace || 'unknown'
    const rawScope = pluginScopes.get(pluginId)
    // 'flag' is session-only (from --plugin-dir / flagSettings) and undefined
    // means the plugin isn't in any settings source. Default both to 'user'
    // since UnifiedInstalledItem doesn't have a 'flag' scope variant.
    const scope =
      rawScope === 'flag' || rawScope === undefined ? 'user' : rawScope
    failedPluginItems.push({
      type: 'failed-plugin',
      id: pluginId,
      name: pluginName,
      marketplace,
      scope,
      errorCount: errors.length,
      errors,
    })
  }

  const standaloneMcps: UnifiedInstalledItem[] = []
  for (const client of mcpClients) {
    if (client.name === 'ide') continue
    if (client.name.startsWith('plugin:')) continue

    standaloneMcps.push({
      type: 'mcp',
      id: `mcp:${client.name}`,
      name: client.name,
      description: undefined,
      scope: client.config.scope,
      status: getMcpStatus(client),
      client: client as any,
    })
  }

  const scopeOrder: Record<string, number> = {
    flagged: -1,
    project: 0,
    local: 1,
    user: 2,
    dynamic: 3,
    builtin: 4,
    claudeai: 5,
  }

  // Build final list by merging plugins (with their child MCPs) and standalone MCPs
  // Group by scope to avoid duplicate scope headers
  const unified: UnifiedInstalledItem[] = []

  const itemsByScope = new Map<string, UnifiedInstalledItem[]>()

  for (const { item, originalScope, childMcps } of pluginsWithChildren) {
    const scope = item.scope
    if (!itemsByScope.has(scope)) {
      itemsByScope.set(scope, [])
    }
    itemsByScope.get(scope)!.push(item)
    // Add child MCPs right after the plugin, indented (use original scope, not 'flagged').
    // Built-in plugins map to 'user' for display since MCP ConfigScope doesn't include 'builtin'.
    for (const { displayName, client } of childMcps) {
      const displayScope = originalScope === 'builtin' ? 'user' : originalScope
      if (!itemsByScope.has(displayScope)) {
        itemsByScope.set(displayScope, [])
      }
      itemsByScope.get(displayScope)!.push({
        type: 'mcp',
        id: `mcp:${client.name}`,
        name: displayName,
        description: undefined,
        scope: displayScope,
        status: getMcpStatus(client),
        client: client as any,
        indented: true,
      })
    }
  }

  for (const mcp of standaloneMcps) {
    const scope = mcp.scope
    if (!itemsByScope.has(scope)) {
      itemsByScope.set(scope, [])
    }
    itemsByScope.get(scope)!.push(mcp)
  }

  for (const failedPlugin of failedPluginItems) {
    const scope = failedPlugin.scope
    if (!itemsByScope.has(scope)) {
      itemsByScope.set(scope, [])
    }
    itemsByScope.get(scope)!.push(failedPlugin)
  }

  // Add flagged (delisted) plugins from user settings.
  // Reason/text are looked up from the cached security messages file.
  for (const [pluginId, entry] of Object.entries(flaggedPlugins)) {
    const parsed = parsePluginIdentifier(pluginId)
    const pluginName = parsed.name || pluginId
    const marketplace = parsed.marketplace || 'unknown'
    if (!itemsByScope.has('flagged')) {
      itemsByScope.set('flagged', [])
    }
    itemsByScope.get('flagged')!.push({
      type: 'flagged-plugin',
      id: pluginId,
      name: pluginName,
      marketplace,
      scope: 'flagged',
      reason: 'delisted',
      text: 'Removed from marketplace',
      flaggedAt: entry.flaggedAt,
    })
  }

  const sortedScopes = [...itemsByScope.keys()].sort(
    (a, b) => (scopeOrder[a] ?? 99) - (scopeOrder[b] ?? 99),
  )

  for (const scope of sortedScopes) {
    const items = itemsByScope.get(scope)!

    // Separate items into plugin groups (with their child MCPs) and standalone MCPs
    // This preserves parent-child relationships that would be broken by naive sorting
    const pluginGroups: UnifiedInstalledItem[][] = []
    const standaloneMcpsInScope: UnifiedInstalledItem[] = []

    let i = 0
    while (i < items.length) {
      const item = items[i]!
      if (
        item.type === 'plugin' ||
        item.type === 'failed-plugin' ||
        item.type === 'flagged-plugin'
      ) {
        const group: UnifiedInstalledItem[] = [item]
        i++
        let nextItem = items[i]
        while (nextItem?.type === 'mcp' && nextItem.indented) {
          group.push(nextItem)
          i++
          nextItem = items[i]
        }
        pluginGroups.push(group)
      } else if (item.type === 'mcp' && !item.indented) {
        standaloneMcpsInScope.push(item)
        i++
      } else {
        // Skip orphaned indented MCPs (shouldn't happen)
        i++
      }
    }

    pluginGroups.sort((a, b) => a[0]!.name.localeCompare(b[0]!.name))

    standaloneMcpsInScope.sort((a, b) => a.name.localeCompare(b.name))

    for (const group of pluginGroups) {
      unified.push(...group)
    }
    unified.push(...standaloneMcpsInScope)
  }

  return unified
}

export function filterUnifiedInstalledItems(
  unifiedItems: UnifiedInstalledItem[],
  searchQuery: string,
): UnifiedInstalledItem[] {
  if (!searchQuery) return unifiedItems
  const lowerQuery = searchQuery.toLowerCase()
  return unifiedItems.filter(
    item =>
      item.name.toLowerCase().includes(lowerQuery) ||
      ('description' in item &&
        item.description?.toLowerCase().includes(lowerQuery)),
  )
}

export function getFlaggedPluginIds(
  unifiedItems: UnifiedInstalledItem[],
): string[] {
  return unifiedItems
    .filter(item => item.type === 'flagged-plugin')
    .map(item => item.id)
}

function getPluginDataDirSizeForUninstall(pluginId: string) {
  const installs = loadInstalledPluginsV2().plugins[pluginId]
  const isLastScope = !installs || installs.length <= 1
  return isLastScope ? getPluginDataDirSize(pluginId) : Promise.resolve(null)
}

export async function executePluginOperation({
  operation,
  plugin,
}: {
  operation: PluginOperation
  plugin: PluginState
}): Promise<PluginOperationOutcome> {
  const pluginScope = (plugin.scope || 'user') as PluginScope
  const isBuiltin = (plugin.scope || 'user') === 'builtin'

  // Built-in plugins can only be enabled/disabled, not updated/uninstalled.
  if (isBuiltin && (operation === 'update' || operation === 'uninstall')) {
    return {
      kind: 'error',
      message: 'Built-in plugins cannot be updated or uninstalled.',
    }
  }

  const pluginId = `${plugin.plugin.name}@${plugin.marketplace}`
  let reverseDependents: string[] | undefined

  // enable/disable omit scope — pluginScope is the install scope from
  // installed_plugins.json (where files are cached), which can diverge
  // from the settings scope (where enablement lives). Passing it trips
  // the cross-scope guard. Auto-detect finds the right scope. #38084
  switch (operation) {
    case 'enable': {
      const enableResult = await enablePluginOp(pluginId)
      if (!enableResult.success) {
        throw new Error(enableResult.message)
      }
      break
    }
    case 'disable': {
      const disableResult = await disablePluginOp(pluginId)
      if (!disableResult.success) {
        throw new Error(disableResult.message)
      }
      reverseDependents = disableResult.reverseDependents
      break
    }
    case 'uninstall': {
      if (isBuiltin) break // guarded above
      // If the plugin is enabled in .freecode/freecode.json (shared with the
      // team), divert to a confirmation dialog that offers to disable in
      // freecode.local.json instead. Check the settings file directly —
      // `pluginScope` (from installed_plugins.json) can be 'user' even when
      // the plugin is ALSO project-enabled, and uninstalling the user-scope
      // install would leave the project enablement active.
      if (isPluginEnabledAtProjectScope(pluginId)) {
        return { kind: 'confirm-project-uninstall' }
      }
      // If the plugin has persistent data (${CLAUDE_PLUGIN_DATA}) AND this
      // is the last scope, prompt before deleting it. For multi-scope
      // installs, the op's isLastScope check won't delete regardless of
      // the user's y/n — showing the dialog would mislead ("y" → nothing
      // happens). Length check mirrors pluginOperations.ts:513.
      const dataSize = await getPluginDataDirSizeForUninstall(pluginId)
      if (dataSize) {
        return { kind: 'confirm-data-cleanup', size: dataSize }
      }
      const result = await uninstallPluginOp(pluginId, pluginScope)
      if (!result.success) {
        throw new Error(result.message)
      }
      reverseDependents = result.reverseDependents
      break
    }
    case 'update': {
      if (isBuiltin) break // guarded above; narrows pluginScope
      const result = await updatePluginOp(pluginId, pluginScope)
      if (!result.success) {
        throw new Error(result.message)
      }
      if (result.alreadyUpToDate) {
        return {
          kind: 'already-up-to-date',
          message: `${plugin.plugin.name} is already at the latest version (${result.newVersion}).`,
        }
      }
      break
    }
  }

  // Operations (enable, disable, uninstall, update) now use centralized functions
  // that handle their own settings updates, so we only need to clear caches here
  clearAllCaches()

  // Prompt for manifest.userConfig + channel userConfig if the plugin ends
  // up enabled. Re-read settings rather than keying on `operation ===
  // 'enable'`: install enables on install, so the menu shows "Disable"
  // first. PluginOptionsFlow itself checks getUnconfiguredOptions — if
  // nothing needs filling, it calls onDone('skipped') immediately.
  const pluginIdNow = `${plugin.plugin.name}@${plugin.marketplace}`
  const settingsAfter = getSettings_DEPRECATED()
  const enabledAfter = settingsAfter?.enabledPlugins?.[pluginIdNow] !== false
  if (enabledAfter) {
    return { kind: 'plugin-options' }
  }

  const operationName =
    operation === 'enable'
      ? 'Enabled'
      : operation === 'disable'
        ? 'Disabled'
        : operation === 'update'
          ? 'Updated'
          : 'Uninstalled'

  // Single-line warning — notification timeout is ~8s, multi-line would scroll off.
  // The persistent record is in the Errors tab (dependency-unsatisfied after reload).
  const depWarn =
    reverseDependents && reverseDependents.length > 0
      ? ` · required by ${reverseDependents.join(', ')}`
      : ''
  return {
    kind: 'done',
    message: `✓ ${operationName} ${plugin.plugin.name}${depWarn}. Run /reload-plugins to apply.`,
  }
}

export function togglePluginInPending({
  pluginId,
  pendingToggles,
  isEnabled,
}: {
  pluginId: string
  pendingToggles: PendingToggleMap
  isEnabled: boolean
}): {
  newPendingToggles: PendingToggleMap
  operation: 'enable' | 'disable'
} {
  const currentPending = pendingToggles.get(pluginId)
  const newPending = new Map(pendingToggles)
  let operation: 'enable' | 'disable'
  if (currentPending) {
    newPending.delete(pluginId)
    operation = currentPending === 'will-disable' ? 'enable' : 'disable'
  } else {
    newPending.set(pluginId, isEnabled ? 'will-disable' : 'will-enable')
    operation = isEnabled ? 'disable' : 'enable'
  }
  return { newPendingToggles: newPending, operation }
}

export async function runPluginToggle(
  operation: 'enable' | 'disable',
  pluginId: string,
): Promise<void> {
  try {
    if (operation === 'enable') {
      await enablePluginOp(pluginId)
    } else {
      await disablePluginOp(pluginId)
    }
    clearAllCaches()
  } catch (err) {
    logError(err)
  }
}

export async function loadMcpbConfiguration({
  plugin,
  pluginId,
}: {
  plugin: LoadedPlugin
  pluginId: string
}): Promise<McpbLoadResult> {
  try {
    const mcpbPath = getMcpbPathFromPlugin(plugin)
    if (!mcpbPath) {
      return { kind: 'error', message: 'No MCPB file found in plugin' }
    }

    const result = await loadMcpbFile(
      mcpbPath,
      plugin.path,
      pluginId,
      undefined,
      undefined,
      true,
    )

    if ('status' in result && result.status === 'needs-config') {
      return { kind: 'needs-config', result }
    }
    return { kind: 'error', message: 'Failed to load MCPB for configuration' }
  } catch (err) {
    const errorMsg = errorMessage(err)
    return {
      kind: 'error',
      message: `Failed to load configuration: ${errorMsg}`,
    }
  }
}

export async function saveMcpbConfiguration({
  plugin,
  pluginId,
  config,
}: {
  plugin: LoadedPlugin
  pluginId: string
  config: UserConfigValues
}): Promise<McpbSaveResult> {
  try {
    const mcpbPath = getMcpbPathFromPlugin(plugin)
    if (!mcpbPath) {
      return { kind: 'missing-file', message: 'No MCPB file found' }
    }

    await loadMcpbFile(mcpbPath, plugin.path, pluginId, undefined, config)
    return { kind: 'saved' }
  } catch (err) {
    const errorMsg = errorMessage(err)
    return {
      kind: 'error',
      message: `Failed to save configuration: ${errorMsg}`,
    }
  }
}

export async function removeFailedPlugin(
  pluginId: string,
  pluginScope: PluginScope,
): Promise<{ success: boolean; message: string }> {
  // Pass scope to uninstallPluginOp so it can find the correct V2
  // installation record and clean up on-disk files. Fall back to
  // default scope if not installable
  // case is guarded by isActive below). deleteDataDir=false: this
  // is a recovery path for a plugin that failed to load — it may
  // be reinstallable, so don't nuke ${CLAUDE_PLUGIN_DATA} silently.
  // The normal uninstall path prompts; this one preserves.
  const result = isInstallableScope(pluginScope)
    ? await uninstallPluginOp(pluginId, pluginScope, false)
    : await uninstallPluginOp(pluginId, 'user', false)
  let success = result.success
  if (!success) {
    // Plugin was never installed (only in enabledPlugins settings).
    // Remove directly from all editable settings sources.
    const editableSources = [
      'userSettings' as const,
      'projectSettings' as const,
      'localSettings' as const,
    ]
    for (const source of editableSources) {
      const settings = getSettingsForSource(source)
      if (settings?.enabledPlugins?.[pluginId] !== undefined) {
        updateSettingsForSource(source, {
          enabledPlugins: {
            ...settings.enabledPlugins,
            [pluginId]: undefined,
          },
        })
        success = true
      }
    }
    // Clear memoized caches so next loadAllPlugins() picks up settings changes
    clearAllCaches()
  }
  return { success, message: result.message }
}

export function removeFlaggedPluginById(id: string): void {
  void removeFlaggedPlugin(id)
}

export function disablePluginInLocalSettings(pluginId: string): {
  success: boolean
  message?: string
} {
  // Write `false` directly — disablePluginOp's cross-scope guard would
  // reject this (plugin isn't in localSettings yet; the override IS the
  // point).
  const { error } = updateSettingsForSource('localSettings', {
    enabledPlugins: {
      ...getSettingsForSource('localSettings')?.enabledPlugins,
      [pluginId]: false,
    },
  })
  if (error) {
    return {
      success: false,
      message: `Failed to write settings: ${error.message}`,
    }
  }
  clearAllCaches()
  return { success: true }
}

export async function uninstallPluginWithDataOption({
  pluginId,
  pluginScope,
  deleteDataDir,
}: {
  pluginId: string
  pluginScope: PluginScope
  deleteDataDir: boolean
}): Promise<{ success: boolean; message: string }> {
  try {
    const result = await uninstallPluginOp(pluginId, pluginScope, deleteDataDir)
    if (!result.success) {
      return { success: false, message: result.message }
    }
    clearAllCaches()
    return { success: true, message: result.message }
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
    }
  }
}

export function savePluginConfiguration({
  pluginId,
  values,
  schema,
}: {
  pluginId: string
  values: PluginOptionValues
  schema: PluginOptionSchema
}): { success: boolean; message?: string } {
  try {
    savePluginOptions(pluginId, values, schema)
    clearAllCaches()
    return { success: true }
  } catch (err) {
    return {
      success: false,
      message: `Failed to save configuration: ${errorMessage(err)}`,
    }
  }
}

export function openPluginUrl(url: string): void {
  void openBrowser(url)
}

export function getMcpServerToolsCount(
  mcpTools: Tool[],
  serverName: string,
): number {
  return filterToolsByServer(mcpTools, serverName).length
}

export function buildMcpServerInfoForView(
  client: MCPServerConnection,
): McpServerInfoForView {
  const scope = client.config.scope
  const configType = client.config.type

  if (configType === 'stdio') {
    return {
      kind: 'stdio',
      server: {
        name: client.name,
        client,
        scope,
        transport: 'stdio',
        config: client.config as McpStdioServerConfig,
      },
    }
  }
  if (configType === 'sse') {
    return {
      kind: 'remote',
      server: {
        name: client.name,
        client,
        scope,
        transport: 'sse',
        isAuthenticated: undefined,
        config: client.config as McpSSEServerConfig,
      },
    }
  }
  if (configType === 'http') {
    return {
      kind: 'remote',
      server: {
        name: client.name,
        client,
        scope,
        transport: 'http',
        isAuthenticated: undefined,
        config: client.config as McpHTTPServerConfig,
      },
    }
  }
  if (configType === 'claudeai-proxy') {
    return {
      kind: 'remote',
      server: {
        name: client.name,
        client,
        scope,
        transport: 'claudeai-proxy',
        isAuthenticated: undefined,
        config: client.config as McpClaudeAIProxyServerConfig,
      },
    }
  }
  // sdk / sse-ide / ws-ide have no tool-list/detail representation.
  return { kind: 'unsupported' }
}

export function getPluginErrorsForPlugin(
  pluginErrors: PluginError[],
  plugin: LoadedPlugin,
  pluginId: string,
): PluginError[] {
  return pluginErrors.filter(
    e =>
      ('plugin' in e && e.plugin === plugin.name) ||
      e.source === pluginId ||
      e.source.startsWith(`${plugin.name}@`),
  )
}

export function getManagePluginsScopeLabel(scope: string): string {
  switch (scope) {
    case 'flagged':
      return 'Flagged'
    case 'project':
      return 'Project'
    case 'local':
      return 'Local'
    case 'user':
      return 'User'
    case 'builtin':
      return 'Built-in'
    case 'dynamic':
      return 'Built-in'
    case 'claudeai':
      return 'Claude.ai'
    default:
      return scope
  }
}
