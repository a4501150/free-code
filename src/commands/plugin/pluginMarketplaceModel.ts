import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import figures from 'figures'
import type { LoadedPlugin } from '../../types/plugin.js'
import { count } from '../../utils/array.js'
import { openBrowser } from '../../utils/browser.js'
import { shouldSkipPluginAutoupdate } from '../../utils/config.js'
import { logForDebugging } from '../../utils/debug.js'
import { errorMessage } from '../../utils/errors.js'
import { pathExists } from '../../utils/file.js'
import { clearAllCaches } from '../../utils/plugins/cacheUtils.js'
import {
  formatInstallCount,
  getInstallCounts,
} from '../../utils/plugins/installCounts.js'
import {
  isPluginGloballyInstalled,
  isPluginInstalled,
} from '../../utils/plugins/installedPluginsManager.js'
import {
  createPluginId,
  detectEmptyMarketplaceReason,
  type EmptyMarketplaceReason,
  formatFailureDetails,
  formatMarketplaceLoadingErrors,
  getMarketplaceSourceDisplay,
  loadMarketplacesWithGracefulDegradation,
} from '../../utils/plugins/marketplaceHelpers.js'
import {
  getMarketplace,
  loadKnownMarketplacesConfig,
  loadKnownMarketplacesConfigSafe,
  refreshMarketplace,
  removeMarketplaceSource,
  setMarketplaceAutoUpdate,
} from '../../utils/plugins/marketplaceManager.js'
import { OFFICIAL_MARKETPLACE_NAME } from '../../utils/plugins/officialMarketplace.js'
import { updatePluginsForMarketplaces } from '../../utils/plugins/pluginAutoupdate.js'
import { installPluginFromMarketplace } from '../../utils/plugins/pluginInstallationHelpers.js'
import { loadAllPlugins } from '../../utils/plugins/pluginLoader.js'
import { isMarketplaceAutoUpdate } from '../../utils/plugins/schemas.js'
import type { PluginMarketplaceEntry } from '../../utils/plugins/schemas.js'
import {
  getSettingsForSource,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'
import { plural } from '../../utils/stringUtils.js'
import { findPluginOptionsTarget } from './pluginOptionsFlowModel.js'

export type InstallablePlugin = {
  entry: PluginMarketplaceEntry
  marketplaceName: string
  pluginId: string
  isInstalled: boolean
}

export type PluginDetailsMenuOption = {
  label: string
  action: string
}

export type MarketplaceInfo = {
  name: string
  totalPlugins: number
  installedCount: number
  source?: string
}

export type MarketplaceState = {
  name: string
  source: string
  lastUpdated?: string
  pluginCount?: number
  installedPlugins?: LoadedPlugin[]
  pendingUpdate?: boolean
  pendingRemove?: boolean
  autoUpdate?: boolean
}

export function isOfficialMarketplace(name: string): boolean {
  return name === OFFICIAL_MARKETPLACE_NAME
}

export function isCommunityManagedPlugin(plugin: InstallablePlugin): boolean {
  return plugin.entry.tags?.includes('community-managed') ?? false
}

export function getPluginInstallCountLabel(
  plugin: InstallablePlugin,
  installCounts: Map<string, number> | null,
): string | null {
  if (!installCounts || !isOfficialMarketplace(plugin.marketplaceName)) {
    return null
  }
  return `${formatInstallCount(installCounts.get(plugin.pluginId) ?? 0)} installs`
}

export function filterInstallablePlugins(
  plugins: InstallablePlugin[],
  query: string,
): InstallablePlugin[] {
  if (!query) return plugins
  const lowerQuery = query.toLowerCase()
  return plugins.filter(
    plugin =>
      plugin.entry.name.toLowerCase().includes(lowerQuery) ||
      plugin.entry.description?.toLowerCase().includes(lowerQuery) ||
      plugin.marketplaceName.toLowerCase().includes(lowerQuery),
  )
}

export function extractGitHubRepo(plugin: InstallablePlugin): string | null {
  const isGitHub =
    plugin.entry.source &&
    typeof plugin.entry.source === 'object' &&
    'source' in plugin.entry.source &&
    plugin.entry.source.source === 'github'

  if (
    isGitHub &&
    typeof plugin.entry.source === 'object' &&
    'repo' in plugin.entry.source
  ) {
    return plugin.entry.source.repo
  }

  return null
}

export function buildPluginDetailsMenuOptions(
  hasHomepage: string | undefined,
  githubRepo: string | null,
): PluginDetailsMenuOption[] {
  const options: PluginDetailsMenuOption[] = [
    { label: 'Install for you (user scope)', action: 'install-user' },
    {
      label: 'Install for all collaborators on this repository (project scope)',
      action: 'install-project',
    },
    {
      label: 'Install for you, in this repo only (local scope)',
      action: 'install-local',
    },
  ]
  if (hasHomepage) {
    options.push({ label: 'Open homepage', action: 'homepage' })
  }
  if (githubRepo) {
    options.push({ label: 'View on GitHub', action: 'github' })
  }
  options.push({ label: 'Back to plugin list', action: 'back' })
  return options
}

export function getPluginDetailsInstallScope(
  action: string | undefined,
): 'user' | 'project' | 'local' | null {
  switch (action) {
    case 'install-user':
      return 'user'
    case 'install-project':
      return 'project'
    case 'install-local':
      return 'local'
    default:
      return null
  }
}

export function getPluginDetailsExternalUrl(
  plugin: InstallablePlugin,
  action: string | undefined,
): string | null {
  if (action === 'homepage') {
    return plugin.entry.homepage ?? null
  }
  if (action === 'github') {
    const repo = extractGitHubRepo(plugin)
    return repo ? `https://github.com/${repo}` : null
  }
  return null
}

export function openPluginExternalUrl(url: string): void {
  void openBrowser(url)
}

export function isLocalPluginSource(source: unknown): source is string {
  return typeof source === 'string' && source.startsWith('./')
}

export async function loadLocalPluginComponentSummary(
  plugin: InstallablePlugin,
): Promise<string | null> {
  const source = plugin.entry.source
  if (!isLocalPluginSource(source)) {
    return null
  }
  try {
    const config = await loadKnownMarketplacesConfigSafe()
    const installLocation = config[plugin.marketplaceName]?.installLocation
    if (!installLocation) {
      return null
    }
    const dir = resolve(installLocation, source)
    const countIn = async (sub: string, ext: string) => {
      try {
        const entries = await readdir(dir + '/' + sub, {
          recursive: true,
        })
        return entries.filter(e => e.endsWith(ext)).length
      } catch {
        return 0
      }
    }
    const [commands, agents, skills] = await Promise.all([
      countIn('commands', '.md'),
      countIn('agents', '.md'),
      countIn('skills', '.md'),
    ])
    const [hasHooks, hasMcpConfig] = await Promise.all([
      pathExists(join(dir, 'hooks', 'hooks.json')),
      pathExists(join(dir, '.mcp.json')),
    ])
    const parts: string[] = []
    if (commands > 0) parts.push(`${commands} command(s)`)
    if (agents > 0) parts.push(`${agents} agent(s)`)
    if (skills > 0) parts.push(`${skills} skill(s)`)
    if (hasHooks) parts.push('hooks')
    if (hasMcpConfig) parts.push('MCP config')
    return parts.length > 0
      ? `Components: ${parts.join(', ')} (from local directory)`
      : 'No components found in local directory'
  } catch {
    // Scan failure keeps the installation-time placeholder.
    return null
  }
}

export function getEmptyMarketplaceMessageLines(
  reason: EmptyMarketplaceReason | null,
): string[] {
  switch (reason) {
    case 'git-not-installed':
      return [
        'Git is required to install marketplaces.',
        'Please install git and restart Claude Code.',
      ]
    case 'all-marketplaces-failed':
      return [
        'Failed to load marketplace data.',
        'Check your network connection.',
      ]
    case 'all-plugins-installed':
      return [
        'All available plugins are already installed.',
        'Check for new plugins later or add more marketplaces.',
      ]
    case 'no-marketplaces-configured':
    default:
      return [
        'No plugins available.',
        'Add a marketplace first using the Marketplaces tab.',
      ]
  }
}

export type BrowseMarketplaceLoadOutcome = {
  marketplaces: MarketplaceInfo[]
  warning: string | null
  selectedMarketplaceName?: string
  selectedPlugin?: InstallablePlugin
  viewState?: 'plugin-list' | 'plugin-details'
  error?: string
}

export async function loadBrowseMarketplaceData({
  targetMarketplace,
  targetPlugin,
}: {
  targetMarketplace?: string
  targetPlugin?: string
}): Promise<BrowseMarketplaceLoadOutcome> {
  let warning: string | null = null
  let marketplacesOut: MarketplaceInfo[] = []
  try {
    const config = await loadKnownMarketplacesConfig()
    const { marketplaces, failures } =
      await loadMarketplacesWithGracefulDegradation(config)

    const marketplaceInfos: MarketplaceInfo[] = []
    for (const {
      name,
      config: marketplaceConfig,
      data: marketplace,
    } of marketplaces) {
      if (marketplace) {
        const installedFromThisMarketplace = count(
          marketplace.plugins,
          plugin => isPluginInstalled(createPluginId(plugin.name, name)),
        )

        marketplaceInfos.push({
          name,
          totalPlugins: marketplace.plugins.length,
          installedCount: installedFromThisMarketplace,
          source: getMarketplaceSourceDisplay(marketplaceConfig.source),
        })
      }
    }

    marketplaceInfos.sort((a, b) => {
      if (a.name === 'claude-plugin-directory') return -1
      if (b.name === 'claude-plugin-directory') return 1
      return 0
    })

    marketplacesOut = marketplaceInfos

    const successCount = count(marketplaces, m => m.data !== null)
    const errorResult = formatMarketplaceLoadingErrors(failures, successCount)
    if (errorResult) {
      if (errorResult.type === 'warning') {
        warning = errorResult.message + '. Showing available marketplaces.'
      } else {
        return {
          marketplaces: marketplaceInfos,
          warning,
          error: errorResult.message,
        }
      }
    }

    const outcome: BrowseMarketplaceLoadOutcome = {
      marketplaces: marketplaceInfos,
      warning,
    }

    if (marketplaceInfos.length === 1 && !targetMarketplace && !targetPlugin) {
      const singleMarketplace = marketplaceInfos[0]
      if (singleMarketplace) {
        outcome.selectedMarketplaceName = singleMarketplace.name
        outcome.viewState = 'plugin-list'
      }
    }

    if (targetPlugin) {
      let foundPlugin: InstallablePlugin | null = null
      let foundMarketplace: string | null = null

      for (const [name] of Object.entries(config)) {
        const marketplace = await getMarketplace(name)
        if (marketplace) {
          const plugin = marketplace.plugins.find(p => p.name === targetPlugin)
          if (plugin) {
            const pluginId = createPluginId(plugin.name, name)
            foundPlugin = {
              entry: plugin,
              marketplaceName: name,
              pluginId,
              isInstalled: isPluginGloballyInstalled(pluginId),
            }
            foundMarketplace = name
            break
          }
        }
      }

      if (foundPlugin && foundMarketplace) {
        const pluginId = foundPlugin.pluginId
        const globallyInstalled = isPluginGloballyInstalled(pluginId)

        if (globallyInstalled) {
          outcome.error = `Plugin '${pluginId}' is already installed globally. Use '/plugin' to manage existing plugins.`
        } else {
          outcome.selectedMarketplaceName = foundMarketplace
          outcome.selectedPlugin = foundPlugin
          outcome.viewState = 'plugin-details'
        }
      } else {
        outcome.error = `Plugin "${targetPlugin}" not found in any marketplace`
      }
    } else if (targetMarketplace) {
      const marketplaceExists = marketplaceInfos.some(
        m => m.name === targetMarketplace,
      )
      if (marketplaceExists) {
        outcome.selectedMarketplaceName = targetMarketplace
        outcome.viewState = 'plugin-list'
      } else {
        outcome.error = `Marketplace "${targetMarketplace}" not found`
      }
    }

    return outcome
  } catch (err) {
    return {
      marketplaces: marketplacesOut,
      warning,
      error: err instanceof Error ? err.message : 'Failed to load marketplaces',
    }
  }
}

export async function loadMarketplacePlugins(marketplaceName: string): Promise<{
  plugins: InstallablePlugin[]
  installCounts?: Map<string, number> | null
  error?: string
}> {
  try {
    const marketplace = await getMarketplace(marketplaceName)
    if (!marketplace) {
      return {
        plugins: [],
        error: `Failed to load marketplace: ${marketplaceName}`,
      }
    }

    const installablePlugins: InstallablePlugin[] = []
    for (const entry of marketplace.plugins) {
      const pluginId = createPluginId(entry.name, marketplaceName)
      installablePlugins.push({
        entry,
        marketplaceName: marketplaceName,
        pluginId,
        isInstalled: isPluginGloballyInstalled(pluginId),
      })
    }

    let installCounts: Map<string, number> | null | undefined
    try {
      const counts = await getInstallCounts()
      installCounts = counts

      if (counts) {
        installablePlugins.sort((a, b) => {
          const countA = counts.get(a.pluginId) ?? 0
          const countB = counts.get(b.pluginId) ?? 0
          if (countA !== countB) return countB - countA
          return a.entry.name.localeCompare(b.entry.name)
        })
      } else {
        installablePlugins.sort((a, b) =>
          a.entry.name.localeCompare(b.entry.name),
        )
      }
    } catch (error) {
      logForDebugging(`Failed to fetch install counts: ${errorMessage(error)}`)
      installablePlugins.sort((a, b) =>
        a.entry.name.localeCompare(b.entry.name),
      )
    }

    return { plugins: installablePlugins, installCounts }
  } catch (err) {
    return {
      plugins: [],
      error: err instanceof Error ? err.message : 'Failed to load plugins',
    }
  }
}

export type BatchPluginInstallOutcome = {
  successCount: number
  failureCount: number
  resultMessage?: string
  errorMessage?: string
}

export async function installSelectedPluginsFromMarketplace(
  pluginsToInstall: InstallablePlugin[],
): Promise<BatchPluginInstallOutcome> {
  let successCount = 0
  let failureCount = 0
  const newFailedPlugins: Array<{ name: string; reason: string }> = []

  for (const plugin of pluginsToInstall) {
    const result = await installPluginFromMarketplace({
      pluginId: plugin.pluginId,
      entry: plugin.entry,
      marketplaceName: plugin.marketplaceName,
      scope: 'user',
    })

    if (result.success) {
      successCount++
    } else {
      failureCount++
      newFailedPlugins.push({
        name: plugin.entry.name,
        reason: result.error,
      })
    }
  }

  clearAllCaches()

  if (failureCount === 0) {
    return {
      successCount,
      failureCount,
      resultMessage:
        `✓ Installed ${successCount} ${plural(successCount, 'plugin')}. ` +
        `Run /reload-plugins to activate.`,
    }
  }
  if (successCount === 0) {
    return {
      successCount,
      failureCount,
      errorMessage: `Failed to install: ${formatFailureDetails(newFailedPlugins, true)}`,
    }
  }
  return {
    successCount,
    failureCount,
    resultMessage:
      `✓ Installed ${successCount} of ${successCount + failureCount} plugins. ` +
      `Failed: ${formatFailureDetails(newFailedPlugins, false)}. ` +
      `Run /reload-plugins to activate successfully installed plugins.`,
  }
}

export type SinglePluginInstallOutcome =
  | { ok: true; loaded: LoadedPlugin | null; message: string }
  | { ok: false; error: string }

export async function installSinglePluginFromMarketplace(
  plugin: InstallablePlugin,
  scope: 'user' | 'project' | 'local' = 'user',
): Promise<SinglePluginInstallOutcome> {
  const result = await installPluginFromMarketplace({
    pluginId: plugin.pluginId,
    entry: plugin.entry,
    marketplaceName: plugin.marketplaceName,
    scope,
  })

  if (result.success) {
    const loaded = await findPluginOptionsTarget(plugin.pluginId)
    return { ok: true, loaded: loaded ?? null, message: result.message }
  }
  return { ok: false, error: result.error }
}

export function formatPluginOptionsDoneMessage(
  outcome: 'configured' | 'skipped' | 'error',
  detail: string | undefined,
  pluginName: string,
): string {
  switch (outcome) {
    case 'configured':
      return `✓ Installed and configured ${pluginName}. Run /reload-plugins to apply.`
    case 'skipped':
      return `✓ Installed ${pluginName}. Run /reload-plugins to apply.`
    case 'error':
      return `Installed but failed to save config: ${detail}`
  }
}

export type DiscoverPluginsLoadOutcome = {
  plugins: InstallablePlugin[]
  installCounts?: Map<string, number> | null
  emptyReason?: EmptyMarketplaceReason | null
  warning: string | null
  error?: string
  selectedPlugin?: InstallablePlugin
  viewState?: 'plugin-details'
}

export async function loadDiscoverPluginsData({
  targetPlugin,
}: {
  targetPlugin?: string
}): Promise<DiscoverPluginsLoadOutcome> {
  let warning: string | null = null
  let pluginsOut: InstallablePlugin[] = []
  let installCounts: Map<string, number> | null | undefined
  let emptyReason: EmptyMarketplaceReason | null | undefined
  try {
    const config = await loadKnownMarketplacesConfig()
    const { marketplaces, failures } =
      await loadMarketplacesWithGracefulDegradation(config)

    const allPlugins: InstallablePlugin[] = []

    for (const { name, data: marketplace } of marketplaces) {
      if (marketplace) {
        for (const entry of marketplace.plugins) {
          const pluginId = createPluginId(entry.name, name)
          allPlugins.push({
            entry,
            marketplaceName: name,
            pluginId,
            isInstalled: isPluginGloballyInstalled(pluginId),
          })
        }
      }
    }

    const uninstalledPlugins = allPlugins.filter(p => !p.isInstalled)
    pluginsOut = uninstalledPlugins

    try {
      const counts = await getInstallCounts()
      installCounts = counts

      if (counts) {
        uninstalledPlugins.sort((a, b) => {
          const countA = counts.get(a.pluginId) ?? 0
          const countB = counts.get(b.pluginId) ?? 0
          if (countA !== countB) return countB - countA
          return a.entry.name.localeCompare(b.entry.name)
        })
      } else {
        uninstalledPlugins.sort((a, b) =>
          a.entry.name.localeCompare(b.entry.name),
        )
      }
    } catch (error) {
      logForDebugging(`Failed to fetch install counts: ${errorMessage(error)}`)
      uninstalledPlugins.sort((a, b) =>
        a.entry.name.localeCompare(b.entry.name),
      )
    }

    const configuredCount = Object.keys(config).length
    if (uninstalledPlugins.length === 0) {
      emptyReason = await detectEmptyMarketplaceReason({
        configuredMarketplaceCount: configuredCount,
        failedMarketplaceCount: failures.length,
      })
    }

    const successCount = count(marketplaces, m => m.data !== null)
    const errorResult = formatMarketplaceLoadingErrors(failures, successCount)
    if (errorResult) {
      if (errorResult.type === 'warning') {
        warning = errorResult.message + '. Showing available plugins.'
      } else {
        return {
          plugins: uninstalledPlugins,
          installCounts,
          emptyReason,
          warning,
          error: errorResult.message,
        }
      }
    }

    const outcome: DiscoverPluginsLoadOutcome = {
      plugins: uninstalledPlugins,
      installCounts,
      emptyReason,
      warning,
    }

    if (targetPlugin) {
      const foundPlugin = allPlugins.find(p => p.entry.name === targetPlugin)

      if (foundPlugin) {
        if (foundPlugin.isInstalled) {
          outcome.error = `Plugin '${foundPlugin.pluginId}' is already installed. Use '/plugin' to manage existing plugins.`
        } else {
          outcome.selectedPlugin = foundPlugin
          outcome.viewState = 'plugin-details'
        }
      } else {
        outcome.error = `Plugin "${targetPlugin}" not found in any marketplace`
      }
    }

    return outcome
  } catch (err) {
    return {
      plugins: pluginsOut,
      installCounts,
      emptyReason,
      warning,
      error: err instanceof Error ? err.message : 'Failed to load plugins',
    }
  }
}

export type ManageMarketplacesLoadOutcome = {
  states: MarketplaceState[]
  processError: string | null
  loadError: string | null
  autoDetails?: { targetIndex: number; marketplace: MarketplaceState }
  autoApply?: { targetIndex: number; states: MarketplaceState[] }
  notFoundMessage?: string
}

function buildMarketplaceStatesFromLoad(
  marketplaces: Awaited<
    ReturnType<typeof loadMarketplacesWithGracefulDegradation>
  >['marketplaces'],
  allPlugins: LoadedPlugin[],
): MarketplaceState[] {
  const states: MarketplaceState[] = []
  for (const { name, config: entry, data: marketplace } of marketplaces) {
    const installedFromMarketplace = allPlugins.filter(plugin =>
      plugin.source.endsWith(`@${name}`),
    )

    states.push({
      name,
      source: getMarketplaceSourceDisplay(entry.source),
      lastUpdated: entry.lastUpdated,
      pluginCount: marketplace?.plugins.length,
      installedPlugins: installedFromMarketplace,
      pendingUpdate: false,
      pendingRemove: false,
      autoUpdate: isMarketplaceAutoUpdate(name, entry),
    })
  }

  states.sort((a, b) => {
    if (a.name === 'claude-plugin-directory') return -1
    if (b.name === 'claude-plugin-directory') return 1
    return a.name.localeCompare(b.name)
  })
  return states
}

export async function loadManageMarketplaceStates({
  autoAction,
}: {
  autoAction?: {
    targetMarketplace: string
    action?: 'update' | 'remove'
  } | null
}): Promise<ManageMarketplacesLoadOutcome> {
  let processError: string | null = null
  try {
    const config = await loadKnownMarketplacesConfig()
    const { enabled, disabled } = await loadAllPlugins()
    const allPlugins = [...enabled, ...disabled]

    const { marketplaces, failures } =
      await loadMarketplacesWithGracefulDegradation(config)

    const states = buildMarketplaceStatesFromLoad(marketplaces, allPlugins)

    const successCount = count(marketplaces, m => m.data !== null)
    const errorResult = formatMarketplaceLoadingErrors(failures, successCount)
    if (errorResult) {
      if (errorResult.type === 'warning') {
        processError = errorResult.message
      } else {
        return {
          states,
          processError: errorResult.message,
          loadError: errorResult.message,
        }
      }
    }

    const outcome: ManageMarketplacesLoadOutcome = {
      states,
      processError,
      loadError: null,
    }

    if (autoAction) {
      const { targetMarketplace, action } = autoAction
      const targetIndex = states.findIndex(s => s.name === targetMarketplace)
      if (targetIndex >= 0) {
        const targetState = states[targetIndex]
        if (action) {
          const newStates = [...states]
          if (action === 'update') {
            newStates[targetIndex]!.pendingUpdate = true
          } else if (action === 'remove') {
            newStates[targetIndex]!.pendingRemove = true
          }
          outcome.autoApply = { targetIndex, states: newStates }
        } else if (targetState) {
          outcome.autoDetails = { targetIndex, marketplace: targetState }
        }
      } else {
        outcome.notFoundMessage = `Marketplace not found: ${targetMarketplace}`
      }
    }

    return outcome
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to load marketplaces'
    return {
      states: [],
      processError: message,
      loadError: message,
    }
  }
}

export type ManageMarketplaceChangesOutcome =
  | {
      ok: true
      states: MarketplaceState[]
      updatedCount: number
      removedCount: number
      updatedPluginCount: number
    }
  | { ok: false; error: string }

export async function applyMarketplaceChanges({
  statesToProcess,
  onProgress,
  onManageComplete,
}: {
  statesToProcess: MarketplaceState[]
  onProgress: (message: string) => void
  onManageComplete?: () => void | Promise<void>
}): Promise<ManageMarketplaceChangesOutcome> {
  try {
    const settings = getSettingsForSource('userSettings')
    let updatedCount = 0
    let removedCount = 0
    const refreshedMarketplaces = new Set<string>()

    for (const state of statesToProcess) {
      if (state.pendingRemove) {
        if (state.installedPlugins && state.installedPlugins.length > 0) {
          const newEnabledPlugins = { ...settings?.enabledPlugins }
          for (const plugin of state.installedPlugins) {
            const pluginId = createPluginId(plugin.name, state.name)
            newEnabledPlugins[pluginId] = false
          }
          updateSettingsForSource('userSettings', {
            enabledPlugins: newEnabledPlugins,
          })
        }

        await removeMarketplaceSource(state.name)
        removedCount++

        continue
      }

      if (state.pendingUpdate) {
        await refreshMarketplace(state.name, (message: string) => {
          onProgress(message)
        })
        updatedCount++
        refreshedMarketplaces.add(state.name.toLowerCase())
      }
    }

    let updatedPluginCount = 0
    if (refreshedMarketplaces.size > 0) {
      const updatedPluginIds = await updatePluginsForMarketplaces(
        refreshedMarketplaces,
      )
      updatedPluginCount = updatedPluginIds.length
    }

    clearAllCaches()

    if (onManageComplete) {
      await onManageComplete()
    }

    const config = await loadKnownMarketplacesConfig()
    const { enabled, disabled } = await loadAllPlugins()
    const allPlugins = [...enabled, ...disabled]

    const { marketplaces } =
      await loadMarketplacesWithGracefulDegradation(config)

    const newStates = buildMarketplaceStatesFromLoad(marketplaces, allPlugins)

    return {
      ok: true,
      states: newStates,
      updatedCount,
      removedCount,
      updatedPluginCount,
    }
  } catch (err) {
    return { ok: false, error: errorMessage(err) }
  }
}

export function buildManageChangesSuccessMessage({
  updatedCount,
  removedCount,
  updatedPluginCount,
}: {
  updatedCount: number
  removedCount: number
  updatedPluginCount: number
}): string | null {
  const actions: string[] = []
  if (updatedCount > 0) {
    const pluginPart =
      updatedPluginCount > 0
        ? ` (${updatedPluginCount} ${plural(updatedPluginCount, 'plugin')} bumped)`
        : ''
    actions.push(
      `Updated ${updatedCount} ${plural(updatedCount, 'marketplace')}${pluginPart}`,
    )
  }
  if (removedCount > 0) {
    actions.push(
      `Removed ${removedCount} ${plural(removedCount, 'marketplace')}`,
    )
  }
  return actions.length > 0 ? `${figures.tick} ${actions.join(', ')}` : null
}

export async function setMarketplaceAutoUpdateSetting(
  marketplaceName: string,
  autoUpdate: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await setMarketplaceAutoUpdate(marketplaceName, autoUpdate)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to update setting',
    }
  }
}

export function buildManageMarketplaceDetailsOptions(
  marketplace: MarketplaceState | null,
): Array<{ label: string; secondaryLabel?: string; value: string }> {
  if (!marketplace) return []

  const options: Array<{
    label: string
    secondaryLabel?: string
    value: string
  }> = [
    {
      label: `Browse plugins (${marketplace.pluginCount ?? 0})`,
      value: 'browse',
    },
    {
      label: 'Update marketplace',
      secondaryLabel: marketplace.lastUpdated
        ? `(last updated ${new Date(marketplace.lastUpdated).toLocaleDateString()})`
        : undefined,
      value: 'update',
    },
  ]

  if (!shouldSkipPluginAutoupdate()) {
    options.push({
      label: marketplace.autoUpdate
        ? 'Disable auto-update'
        : 'Enable auto-update',
      value: 'toggle-auto-update',
    })
  }

  options.push({ label: 'Remove marketplace', value: 'remove' })

  return options
}

export function hasPendingMarketplaceChanges(
  states: MarketplaceState[],
): boolean {
  return states.some(state => state.pendingUpdate || state.pendingRemove)
}

export function getPendingMarketplaceCounts(states: MarketplaceState[]): {
  updateCount: number
  removeCount: number
} {
  const updateCount = count(states, s => s.pendingUpdate)
  const removeCount = count(states, s => s.pendingRemove)
  return { updateCount, removeCount }
}

export function togglePendingMarketplaceUpdate(
  states: MarketplaceState[],
  marketplaceIndex: number,
): MarketplaceState[] {
  return states.map((state, idx) =>
    idx === marketplaceIndex
      ? {
          ...state,
          pendingUpdate: !state.pendingUpdate,
          pendingRemove: state.pendingUpdate ? state.pendingRemove : false,
        }
      : state,
  )
}

export function shouldShowMarketplaceAutoUpdateNotice(
  marketplace: MarketplaceState,
): boolean {
  return !shouldSkipPluginAutoupdate() && !!marketplace.autoUpdate
}

export function formatMarketplaceUpdatedDate(lastUpdated?: string): string {
  return lastUpdated ? new Date(lastUpdated).toLocaleDateString() : ''
}
