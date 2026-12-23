import type { PluginError } from '../../../types/plugin.js'
import { errorMessage } from '../../../utils/errors.js'
import { clearAllCaches } from '../../../utils/plugins/cacheUtils.js'
import { loadMarketplacesWithGracefulDegradation } from '../../../utils/plugins/marketplaceHelpers.js'
import {
  loadKnownMarketplacesConfig,
  removeMarketplaceSource,
} from '../../../utils/plugins/marketplaceManager.js'
import { getPluginEditableScopes } from '../../../utils/plugins/pluginStartupCheck.js'
import type { EditableSettingSource } from '../../../utils/settings/constants.js'
import {
  getSettingsForSource,
  updateSettingsForSource,
} from '../../../utils/settings/settings.js'
import {
  formatErrorMessage,
  getErrorGuidance,
} from '../../../commands/plugin/PluginErrors.js'
import { parsePluginArgs } from '../../../commands/plugin/parseArgs.js'
import type { ViewState } from '../../../commands/plugin/types.js'

export type PluginSettingsTabId =
  | 'discover'
  | 'installed'
  | 'marketplaces'
  | 'errors'

export type PluginInstallationStatusLike = {
  marketplaces: Array<{
    name: string
    status: 'pending' | 'installing' | 'installed' | 'failed'
    error?: string
  }>
}

export type ErrorRowAction =
  | { kind: 'navigate'; tab: PluginSettingsTabId; viewState: ViewState }
  | {
      kind: 'remove-extra-marketplace'
      name: string
      sources: Array<{ source: EditableSettingSource; scope: string }>
    }
  | { kind: 'remove-installed-marketplace'; name: string }
  | { kind: 'none' }

export type PluginErrorRow = {
  label: string
  message: string
  guidance?: string | null
  action: ErrorRowAction
  scope?: string
}

export function getPluginSettingsRoute(args: string[]): {
  initialViewState: ViewState
  initialTab: PluginSettingsTabId
  cliMode: boolean
} {
  const parsedCommand = parsePluginArgs(args[0])
  const initialViewState = getInitialViewState(parsedCommand)
  const initialTab = getInitialTab(initialViewState)
  const cliMode =
    parsedCommand.type === 'marketplace' &&
    parsedCommand.action === 'add' &&
    parsedCommand.target !== undefined
  return { initialViewState, initialTab, cliMode }
}

function getInitialViewState(
  parsedCommand: ReturnType<typeof parsePluginArgs>,
): ViewState {
  switch (parsedCommand.type) {
    case 'help':
      return { type: 'help' }
    case 'validate':
      return { type: 'validate', path: parsedCommand.path ?? '' }
    case 'install':
      if (parsedCommand.marketplace) {
        return {
          type: 'browse-marketplace',
          targetMarketplace: parsedCommand.marketplace,
          targetPlugin: parsedCommand.plugin,
        }
      }
      if (parsedCommand.plugin) {
        return {
          type: 'discover-plugins',
          targetPlugin: parsedCommand.plugin,
        }
      }
      return { type: 'discover-plugins' }
    case 'manage':
      return { type: 'manage-plugins' }
    case 'uninstall':
      return {
        type: 'manage-plugins',
        targetPlugin: parsedCommand.plugin,
        action: 'uninstall',
      }
    case 'enable':
      return {
        type: 'manage-plugins',
        targetPlugin: parsedCommand.plugin,
        action: 'enable',
      }
    case 'disable':
      return {
        type: 'manage-plugins',
        targetPlugin: parsedCommand.plugin,
        action: 'disable',
      }
    case 'marketplace':
      if (parsedCommand.action === 'list') {
        return { type: 'marketplace-list' }
      }
      if (parsedCommand.action === 'add') {
        return {
          type: 'add-marketplace',
          initialValue: parsedCommand.target,
        }
      }
      if (parsedCommand.action === 'remove') {
        return {
          type: 'manage-marketplaces',
          targetMarketplace: parsedCommand.target,
          action: 'remove',
        }
      }
      if (parsedCommand.action === 'update') {
        return {
          type: 'manage-marketplaces',
          targetMarketplace: parsedCommand.target,
          action: 'update',
        }
      }
      return { type: 'marketplace-menu' }
    case 'menu':
    default:
      return { type: 'discover-plugins' }
  }
}

function getInitialTab(viewState: ViewState): PluginSettingsTabId {
  if (viewState.type === 'manage-plugins') return 'installed'
  if (viewState.type === 'manage-marketplaces') return 'marketplaces'
  return 'discover'
}

export async function loadMarketplaceListMessage(): Promise<string> {
  try {
    const config = await loadKnownMarketplacesConfig()
    const names = Object.keys(config)
    if (names.length === 0) {
      return 'No marketplaces configured'
    }
    return `Configured marketplaces:\n${names.map(n => `  • ${n}`).join('\n')}`
  } catch (err) {
    return `Error loading marketplaces: ${errorMessage(err)}`
  }
}

export async function loadMarketplaceLoadFailures(): Promise<
  Array<{ name: string; error: string }>
> {
  try {
    const config = await loadKnownMarketplacesConfig()
    const { failures } = await loadMarketplacesWithGracefulDegradation(config)
    return failures
  } catch {
    // Ignore — if we can't load config, other tabs handle it
    return []
  }
}

function getExtraMarketplaceSourceInfo(name: string): {
  editableSources: Array<{ source: EditableSettingSource; scope: string }>
} {
  const editableSources: Array<{
    source: EditableSettingSource
    scope: string
  }> = []

  const sourcesToCheck = [
    { source: 'userSettings' as const, scope: 'user' },
    { source: 'projectSettings' as const, scope: 'project' },
    { source: 'localSettings' as const, scope: 'local' },
  ]

  for (const { source, scope } of sourcesToCheck) {
    const settings = getSettingsForSource(source)
    if (settings?.extraKnownMarketplaces?.[name]) {
      editableSources.push({ source, scope })
    }
  }

  return { editableSources }
}

function buildMarketplaceAction(name: string): ErrorRowAction {
  const { editableSources } = getExtraMarketplaceSourceInfo(name)

  if (editableSources.length > 0) {
    return {
      kind: 'remove-extra-marketplace',
      name,
      sources: editableSources,
    }
  }

  return {
    kind: 'navigate',
    tab: 'marketplaces',
    viewState: {
      type: 'manage-marketplaces',
      targetMarketplace: name,
      action: 'remove',
    },
  }
}

function buildPluginAction(pluginName: string): ErrorRowAction {
  return {
    kind: 'navigate',
    tab: 'installed',
    viewState: {
      type: 'manage-plugins',
      targetPlugin: pluginName,
      action: 'uninstall',
    },
  }
}

const TRANSIENT_ERROR_TYPES = new Set([
  'git-auth-failed',
  'git-timeout',
  'network-error',
])

function isTransientError(error: PluginError): boolean {
  return TRANSIENT_ERROR_TYPES.has(error.type)
}

function getPluginNameFromError(error: PluginError): string | undefined {
  if ('pluginId' in error && error.pluginId) return error.pluginId
  if ('plugin' in error && error.plugin) return error.plugin
  if (error.source.includes('@')) return error.source.split('@')[0]
  return undefined
}

export function buildPluginErrorDisplayRows({
  errors,
  installationStatus,
  marketplaceLoadFailures,
}: {
  errors: PluginError[]
  installationStatus: PluginInstallationStatusLike
  marketplaceLoadFailures: Array<{ name: string; error: string }>
}): PluginErrorRow[] {
  const failedMarketplaces = installationStatus.marketplaces.filter(
    m => m.status === 'failed',
  )
  const failedMarketplaceNames = new Set(failedMarketplaces.map(m => m.name))

  const transientErrors = errors.filter(isTransientError)

  const extraMarketplaceErrors = errors.filter(
    e =>
      (e.type === 'marketplace-not-found' ||
        e.type === 'marketplace-load-failed') &&
      !failedMarketplaceNames.has(e.marketplace),
  )

  const pluginLoadingErrors = errors.filter(e => {
    if (isTransientError(e)) return false
    if (
      e.type === 'marketplace-not-found' ||
      e.type === 'marketplace-load-failed'
    ) {
      return false
    }
    return getPluginNameFromError(e) !== undefined
  })

  const otherErrors = errors.filter(e => {
    if (isTransientError(e)) return false
    if (
      e.type === 'marketplace-not-found' ||
      e.type === 'marketplace-load-failed'
    ) {
      return false
    }
    return getPluginNameFromError(e) === undefined
  })

  const pluginScopes = getPluginEditableScopes()

  const rows: PluginErrorRow[] = []

  for (const error of transientErrors) {
    const pluginName =
      'pluginId' in error
        ? error.pluginId
        : 'plugin' in error
          ? error.plugin
          : undefined
    rows.push({
      label: pluginName ?? error.source,
      message: formatErrorMessage(error),
      guidance: 'Restart to retry loading plugins',
      action: { kind: 'none' },
    })
  }

  const shownMarketplaceNames = new Set<string>()

  for (const m of failedMarketplaces) {
    shownMarketplaceNames.add(m.name)
    const action = buildMarketplaceAction(m.name)
    const sourceInfo = getExtraMarketplaceSourceInfo(m.name)
    const scope = sourceInfo.editableSources[0]?.scope
    rows.push({
      label: m.name,
      message: m.error ?? 'Installation failed',
      guidance: undefined,
      action,
      scope,
    })
  }

  for (const e of extraMarketplaceErrors) {
    const marketplace = 'marketplace' in e ? e.marketplace : e.source
    if (shownMarketplaceNames.has(marketplace)) continue
    shownMarketplaceNames.add(marketplace)
    const action = buildMarketplaceAction(marketplace)
    const sourceInfo = getExtraMarketplaceSourceInfo(marketplace)
    const scope = sourceInfo.editableSources[0]?.scope
    rows.push({
      label: marketplace,
      message: formatErrorMessage(e),
      guidance: getErrorGuidance(e),
      action,
      scope,
    })
  }

  for (const m of marketplaceLoadFailures) {
    if (shownMarketplaceNames.has(m.name)) continue
    shownMarketplaceNames.add(m.name)
    rows.push({
      label: m.name,
      message: m.error,
      action: { kind: 'remove-installed-marketplace', name: m.name },
    })
  }

  const shownPluginNames = new Set<string>()
  for (const error of pluginLoadingErrors) {
    const pluginName = getPluginNameFromError(error)
    if (pluginName && shownPluginNames.has(pluginName)) continue
    if (pluginName) shownPluginNames.add(pluginName)

    const marketplace = 'marketplace' in error ? error.marketplace : undefined
    const scope = pluginName
      ? (pluginScopes.get(error.source) ?? pluginScopes.get(pluginName))
      : undefined
    rows.push({
      label: pluginName
        ? marketplace
          ? `${pluginName} @ ${marketplace}`
          : pluginName
        : error.source,
      message: formatErrorMessage(error),
      guidance: getErrorGuidance(error),
      action: pluginName ? buildPluginAction(pluginName) : { kind: 'none' },
      scope,
    })
  }

  for (const error of otherErrors) {
    rows.push({
      label: error.source,
      message: formatErrorMessage(error),
      guidance: getErrorGuidance(error),
      action: { kind: 'none' },
    })
  }

  return rows
}

export function removeExtraMarketplace(
  name: string,
  sources: Array<{ source: EditableSettingSource }>,
): void {
  for (const { source } of sources) {
    const settings = getSettingsForSource(source)
    if (!settings) continue

    const updates: Record<string, unknown> = {}

    if (settings.extraKnownMarketplaces?.[name]) {
      updates.extraKnownMarketplaces = {
        ...settings.extraKnownMarketplaces,
        [name]: undefined,
      }
    }

    if (settings.enabledPlugins) {
      const suffix = `@${name}`
      let removedPlugins = false
      const updatedPlugins = { ...settings.enabledPlugins }
      for (const pluginId in updatedPlugins) {
        if (pluginId.endsWith(suffix)) {
          updatedPlugins[pluginId] = undefined
          removedPlugins = true
        }
      }
      if (removedPlugins) {
        updates.enabledPlugins = updatedPlugins
      }
    }

    if (Object.keys(updates).length > 0) {
      updateSettingsForSource(source, updates)
    }
  }
  clearAllCaches()
}

export async function removeInstalledMarketplace(name: string): Promise<void> {
  await removeMarketplaceSource(name)
  clearAllCaches()
}

export function getPluginErrorsTabTitle(
  pluginErrors: PluginError[],
  installationStatus: PluginInstallationStatusLike,
): string {
  let pluginErrorCount = pluginErrors.length
  for (const m of installationStatus.marketplaces) {
    if (m.status === 'failed') pluginErrorCount++
  }
  return pluginErrorCount > 0 ? `Errors (${pluginErrorCount})` : 'Errors'
}
