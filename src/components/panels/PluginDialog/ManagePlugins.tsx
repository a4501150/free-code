/**
 * Host-agnostic plugin-management dialog (the /plugin Installed tab): renders
 * from neutral props — MCP clients, MCP tools and plugin errors come in as
 * data. The REPL host adapter (commands/plugin/ManagePlugins.tsx) reads the
 * AppState slices and wires the props.
 */

import figures from 'figures'
import * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConfigurableShortcutHint } from '../../../components/ConfigurableShortcutHint.js'
import { Byline } from '../../../components/design-system/Byline.js'
import { MCPRemoteServerMenu } from '../../../components/mcp/MCPRemoteServerMenu.js'
import { MCPStdioServerMenu } from '../../../components/mcp/MCPStdioServerMenu.js'
import { MCPToolDetailView } from '../../../components/mcp/MCPToolDetailView.js'
import { MCPToolListView } from '../../../components/mcp/MCPToolListView.js'
import { SearchBox } from '../../../components/SearchBox.js'
import { useSearchInput } from '../../../hooks/useSearchInput.js'
import { useTerminalSize } from '../../../hooks/useTerminalSize.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- useInput needed for raw search mode text input
import { Box, Text, useInput, useTerminalFocus } from '../../../ink.js'
import {
  useKeybinding,
  useKeybindings,
} from '../../../keybindings/useKeybinding.js'
import { useMcpToggleEnabled } from '../../../services/mcp/MCPConnectionManager.js'
import type { MCPServerConnection } from '../../../services/mcp/types.js'
import type { Tool } from '../../../Tool.js'
import type { PluginError } from '../../../types/plugin.js'
import { toError } from '../../../utils/errors.js'
import { logError } from '../../../utils/log.js'
import type {
  McpbNeedsConfigResult,
  UserConfigValues,
} from '../../../utils/plugins/mcpbHandler.js'
import type { PluginScope } from '../../../utils/plugins/schemas.js'
import {
  loadPluginOptions,
  type PluginOptionSchema,
} from '../../../utils/plugins/pluginOptionsStorage.js'
import {
  getFlaggedPlugins,
  markFlaggedPluginsSeen,
} from '../../../utils/plugins/pluginFlagging.js'
import { pluginDataDirPath } from '../../../utils/plugins/pluginDirectories.js'
import { plural } from '../../../utils/stringUtils.js'
import {
  formatErrorMessage,
  getErrorGuidance,
} from '../../../commands/plugin/PluginErrors.js'
import { PluginOptionsDialog } from '../../../commands/plugin/PluginOptionsDialog.js'
import { PluginOptionsFlow } from '../../../commands/plugin/PluginOptionsFlow.js'
import type { ViewState as ParentViewState } from '../../../commands/plugin/types.js'
import { UnifiedInstalledCell } from '../../../commands/plugin/UnifiedInstalledCell.js'
import type { UnifiedInstalledItem } from '../../../commands/plugin/unifiedTypes.js'
import { usePagination } from '../../../commands/plugin/usePagination.js'
import {
  type FailedPluginInfo,
  type FlaggedPluginInfo,
  type MarketplaceInfo,
  type PendingToggleMap,
  type PluginComponentsData,
  type PluginOperation,
  type PluginState,
  buildMcpServerInfoForView,
  checkIfLocalPlugin,
  detectPluginHasMcpb,
  disablePluginInLocalSettings,
  executePluginOperation,
  filterUnifiedInstalledItems,
  getFlaggedPluginIds,
  getManagePluginsScopeLabel,
  getMcpServerToolsCount,
  getPluginEnabledInSettings,
  getPluginErrorsForPlugin,
  getUnifiedInstalledItems,
  isBuiltinPluginMarketplace,
  loadManagePluginsInitialData,
  loadMcpbConfiguration,
  loadPluginComponentsData,
  openPluginUrl,
  removeFailedPlugin,
  removeFlaggedPluginById,
  resolveAutoNavigationTarget,
  runPluginToggle,
  saveMcpbConfiguration,
  savePluginConfiguration,
  togglePluginInPending,
  uninstallPluginWithDataOption,
} from './managePluginsModel.js'

export type ManagePluginsDialogProps = {
  setViewState: (state: ParentViewState) => void
  setResult: (result: string | null) => void
  onManageComplete?: () => void | Promise<void>
  onSearchModeChange?: (isActive: boolean) => void
  targetPlugin?: string
  targetMarketplace?: string
  action?: 'enable' | 'disable' | 'uninstall'
  /** MCP clients from the host store — drives server status/tool counts. */
  mcpClients: MCPServerConnection[]
  /** MCP tools from the host store — counted per server in plugin details. */
  mcpTools: Tool[]
  /** Plugin loader errors from the host store — surfaced on affected plugins. */
  pluginErrors: PluginError[]
}

type ViewState =
  | 'plugin-list'
  | 'plugin-details'
  | 'configuring'
  | { type: 'plugin-options' }
  | { type: 'configuring-options'; schema: PluginOptionSchema }
  | 'confirm-project-uninstall'
  | { type: 'confirm-data-cleanup'; size: { bytes: number; human: string } }
  | { type: 'flagged-detail'; plugin: FlaggedPluginInfo }
  | { type: 'failed-plugin-details'; plugin: FailedPluginInfo }
  | { type: 'mcp-detail'; client: MCPServerConnection }
  | { type: 'mcp-tools'; client: MCPServerConnection }
  | { type: 'mcp-tool-detail'; client: MCPServerConnection; tool: Tool }

function PluginComponentsDisplay({
  plugin,
  marketplace,
}: {
  plugin: Parameters<typeof loadPluginComponentsData>[0]['plugin']
  marketplace: string
}): React.ReactNode {
  const [components, setComponents] = useState<PluginComponentsData | null>(
    null,
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadComponents() {
      const result = await loadPluginComponentsData({ plugin, marketplace })
      if (cancelled) return
      if (result.kind === 'loaded') {
        setComponents(result.components)
      } else {
        setError(result.message)
      }
      setLoading(false)
    }
    void loadComponents()
    return () => {
      cancelled = true
    }
  }, [
    plugin.name,
    plugin.commandsPath,
    plugin.commandsPaths,
    plugin.agentsPath,
    plugin.agentsPaths,
    plugin.skillsPath,
    plugin.skillsPaths,
    plugin.hooksConfig,
    plugin.mcpServers,
    marketplace,
  ])

  if (loading) {
    return null // Don't show loading state for cleaner UI
  }

  if (error) {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Text bold>Components:</Text>
        <Text dimColor>Error: {error}</Text>
      </Box>
    )
  }

  if (!components) {
    return null
  }

  const hasComponents =
    components.commands ||
    components.agents ||
    components.skills ||
    components.hooks ||
    components.mcpServers

  if (!hasComponents) {
    return null
  }

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold>Installed components:</Text>
      {components.commands ? (
        <Text dimColor>
          • Commands:{' '}
          {typeof components.commands === 'string'
            ? components.commands
            : Array.isArray(components.commands)
              ? components.commands.join(', ')
              : Object.keys(components.commands).join(', ')}
        </Text>
      ) : null}
      {components.agents ? (
        <Text dimColor>
          • Agents:{' '}
          {typeof components.agents === 'string'
            ? components.agents
            : Array.isArray(components.agents)
              ? components.agents.join(', ')
              : Object.keys(components.agents).join(', ')}
        </Text>
      ) : null}
      {components.skills ? (
        <Text dimColor>
          • Skills:{' '}
          {typeof components.skills === 'string'
            ? components.skills
            : Array.isArray(components.skills)
              ? components.skills.join(', ')
              : Object.keys(components.skills).join(', ')}
        </Text>
      ) : null}
      {components.hooks ? (
        <Text dimColor>
          • Hooks:{' '}
          {typeof components.hooks === 'string'
            ? components.hooks
            : Array.isArray(components.hooks)
              ? components.hooks.map(String).join(', ')
              : typeof components.hooks === 'object' &&
                  components.hooks !== null
                ? Object.keys(components.hooks).join(', ')
                : String(components.hooks)}
        </Text>
      ) : null}
      {components.mcpServers ? (
        <Text dimColor>
          • MCP Servers:{' '}
          {typeof components.mcpServers === 'string'
            ? components.mcpServers
            : Array.isArray(components.mcpServers)
              ? components.mcpServers.map(String).join(', ')
              : typeof components.mcpServers === 'object' &&
                  components.mcpServers !== null
                ? Object.keys(components.mcpServers).join(', ')
                : String(components.mcpServers)}
        </Text>
      ) : null}
    </Box>
  )
}

export function ManagePlugins({
  setViewState: setParentViewState,
  setResult,
  onManageComplete,
  onSearchModeChange,
  targetPlugin,
  targetMarketplace,
  action,
  mcpClients,
  mcpTools,
  pluginErrors,
}: ManagePluginsDialogProps): React.ReactNode {
  const flaggedPlugins = getFlaggedPlugins()

  const [isSearchMode, setIsSearchModeRaw] = useState(false)
  const setIsSearchMode = useCallback(
    (active: boolean) => {
      setIsSearchModeRaw(active)
      onSearchModeChange?.(active)
    },
    [onSearchModeChange],
  )
  const isTerminalFocused = useTerminalFocus()
  const { columns: terminalWidth } = useTerminalSize()

  const [viewState, setViewState] = useState<ViewState>('plugin-list')

  const [selectedPlugin, setSelectedPlugin] = useState<PluginState | null>(null)

  const [marketplaces, setMarketplaces] = useState<MarketplaceInfo[]>([])
  const [pluginStates, setPluginStates] = useState<PluginState[]>([])
  const [loading, setLoading] = useState(true)
  const [pendingToggles, setPendingToggles] = useState<PendingToggleMap>(
    new Map(),
  )

  // Guard to prevent auto-navigation from re-triggering after the user
  // navigates away (targetPlugin is never cleared by the parent).
  const hasAutoNavigated = useRef(false)
  // Auto-action (enable/disable/uninstall) to fire after auto-navigation lands.
  // Ref, not state: it's consumed by a one-shot effect that already re-runs on
  // viewState/selectedPlugin, so a render-triggering state var would be redundant.
  const pendingAutoActionRef = useRef<
    'enable' | 'disable' | 'uninstall' | undefined
  >(undefined)

  const toggleMcpServer = useMcpToggleEnabled()

  const handleBack = React.useCallback(() => {
    if (viewState === 'plugin-details') {
      setViewState('plugin-list')
      setSelectedPlugin(null)
      setProcessError(null)
    } else if (
      typeof viewState === 'object' &&
      viewState.type === 'failed-plugin-details'
    ) {
      setViewState('plugin-list')
      setProcessError(null)
    } else if (viewState === 'configuring') {
      setViewState('plugin-details')
      setConfigNeeded(null)
    } else if (
      typeof viewState === 'object' &&
      (viewState.type === 'plugin-options' ||
        viewState.type === 'configuring-options')
    ) {
      // Cancel mid-sequence — plugin is already enabled, just bail to list.
      // User can configure later via the Configure options menu if they want.
      setViewState('plugin-list')
      setSelectedPlugin(null)
      setResult(
        'Plugin enabled. Configuration skipped — run /reload-plugins to apply.',
      )
      if (onManageComplete) {
        void onManageComplete()
      }
    } else if (
      typeof viewState === 'object' &&
      viewState.type === 'flagged-detail'
    ) {
      setViewState('plugin-list')
      setProcessError(null)
    } else if (
      typeof viewState === 'object' &&
      viewState.type === 'mcp-detail'
    ) {
      setViewState('plugin-list')
      setProcessError(null)
    } else if (
      typeof viewState === 'object' &&
      viewState.type === 'mcp-tools'
    ) {
      setViewState({ type: 'mcp-detail', client: viewState.client })
    } else if (
      typeof viewState === 'object' &&
      viewState.type === 'mcp-tool-detail'
    ) {
      setViewState({ type: 'mcp-tools', client: viewState.client })
    } else {
      if (pendingToggles.size > 0) {
        setResult('Run /reload-plugins to apply plugin changes.')
        return
      }
      setParentViewState({ type: 'menu' })
    }
  }, [viewState, setParentViewState, pendingToggles, setResult])

  // Escape when not in search mode - go back.
  // Excludes confirm-project-uninstall (has its own confirm:no handler in
  // Confirmation context — letting this fire would create competing handlers)
  // and confirm-data-cleanup (uses raw useInput where n and escape are
  // DIFFERENT actions: keep-data vs cancel).
  useKeybinding('confirm:no', handleBack, {
    context: 'Confirmation',
    isActive:
      (viewState !== 'plugin-list' || !isSearchMode) &&
      viewState !== 'confirm-project-uninstall' &&
      !(
        typeof viewState === 'object' &&
        viewState.type === 'confirm-data-cleanup'
      ),
  })

  const unifiedItems = useMemo(
    () =>
      getUnifiedInstalledItems({
        pluginStates,
        mcpClients,
        pluginErrors,
        pendingToggles,
        flaggedPlugins,
      }),
    [pluginStates, mcpClients, pluginErrors, pendingToggles, flaggedPlugins],
  )

  // Search input only exists on the non-empty list view, so search mode must
  // never outlive that view — otherwise the keydown handler that clears/exits
  // search unmounts and the dialog stops responding to keys.
  const listSearchable =
    viewState === 'plugin-list' && !loading && unifiedItems.length > 0
  const {
    query: searchQuery,
    setQuery: setSearchQuery,
    cursorOffset: searchCursorOffset,
    handleKeyDown: searchInputKeyDown,
  } = useSearchInput({
    isActive: listSearchable && isSearchMode,
    onExit: () => {
      setIsSearchMode(false)
    },
  })
  useEffect(() => {
    if (isSearchMode && !listSearchable) {
      setIsSearchMode(false)
    }
  }, [isSearchMode, listSearchable, setIsSearchMode])

  // Mark flagged plugins as seen when the Installed view renders them.
  // After 48 hours from seenAt, they auto-clear on next load.
  const flaggedIds = useMemo(
    () => getFlaggedPluginIds(unifiedItems),
    [unifiedItems],
  )
  useEffect(() => {
    if (flaggedIds.length > 0) {
      void markFlaggedPluginsSeen(flaggedIds)
    }
  }, [flaggedIds])

  const filteredItems = useMemo(
    () => filterUnifiedInstalledItems(unifiedItems, searchQuery),
    [unifiedItems, searchQuery],
  )

  const [selectedIndex, setSelectedIndex] = useState(0)

  const pagination = usePagination<UnifiedInstalledItem>({
    totalItems: filteredItems.length,
    selectedIndex,
    maxVisible: 8,
  })

  const [detailsMenuIndex, setDetailsMenuIndex] = useState(0)
  const [isProcessing, setIsProcessing] = useState(false)
  const [processError, setProcessError] = useState<string | null>(null)

  const [configNeeded, setConfigNeeded] =
    useState<McpbNeedsConfigResult | null>(null)
  const [_isLoadingConfig, setIsLoadingConfig] = useState(false)
  const [selectedPluginHasMcpb, setSelectedPluginHasMcpb] = useState(false)

  // Reads raw marketplace.json to work with old cached marketplaces
  useEffect(() => {
    if (!selectedPlugin) {
      setSelectedPluginHasMcpb(false)
      return
    }

    let cancelled = false
    async function detectMcpb() {
      const hasMcpb = await detectPluginHasMcpb(selectedPlugin!.plugin)
      if (!cancelled) {
        setSelectedPluginHasMcpb(hasMcpb)
      }
    }

    void detectMcpb()
    return () => {
      cancelled = true
    }
  }, [selectedPlugin])

  useEffect(() => {
    async function loadInstalledPlugins() {
      setLoading(true)
      try {
        const { marketplaces: marketplaceInfos, pluginStates: allStates } =
          await loadManagePluginsInitialData()
        setMarketplaces(marketplaceInfos)
        setPluginStates(allStates)
        setSelectedIndex(0)
      } finally {
        setLoading(false)
      }
    }

    void loadInstalledPlugins()
  }, [])

  useEffect(() => {
    if (hasAutoNavigated.current) return
    if (targetPlugin && marketplaces.length > 0 && !loading) {
      const target = resolveAutoNavigationTarget({
        targetPlugin,
        targetMarketplace,
        marketplaces,
        unifiedItems,
      })
      if (target.kind === 'plugin') {
        setSelectedPlugin(target.plugin)
        setViewState('plugin-details')
        pendingAutoActionRef.current = action
        hasAutoNavigated.current = true
        return
      }
      if (target.kind === 'failed') {
        setViewState({
          type: 'failed-plugin-details',
          plugin: target.plugin,
        })
        hasAutoNavigated.current = true
      }

      // No match in loaded OR failed plugins — close the dialog with a
      // message rather than silently landing on the plugin list. Only do
      // this when an action was requested (e.g. /plugin uninstall X);
      // plain navigation (/plugin manage) should still just show the list.
      if (!hasAutoNavigated.current && action) {
        hasAutoNavigated.current = true
        setResult(`Plugin "${targetPlugin}" is not installed in this project`)
      }
    }
  }, [
    targetPlugin,
    targetMarketplace,
    marketplaces,
    loading,
    unifiedItems,
    action,
    setResult,
  ])

  const handleSingleOperation = async (operation: PluginOperation) => {
    if (!selectedPlugin) return

    setIsProcessing(true)
    setProcessError(null)

    try {
      const outcome = await executePluginOperation({
        operation,
        plugin: selectedPlugin,
      })
      switch (outcome.kind) {
        case 'error':
          setIsProcessing(false)
          setProcessError(outcome.message)
          return
        case 'confirm-project-uninstall':
          setIsProcessing(false)
          setViewState('confirm-project-uninstall')
          return
        case 'confirm-data-cleanup':
          setIsProcessing(false)
          setViewState({ type: 'confirm-data-cleanup', size: outcome.size })
          return
        case 'already-up-to-date':
          setResult(outcome.message)
          if (onManageComplete) {
            await onManageComplete()
          }
          setParentViewState({ type: 'menu' })
          return
        case 'plugin-options':
          setIsProcessing(false)
          setViewState({ type: 'plugin-options' })
          return
        case 'done':
          setResult(outcome.message)
          if (onManageComplete) {
            await onManageComplete()
          }
          setParentViewState({ type: 'menu' })
          return
      }
    } catch (error) {
      setIsProcessing(false)
      const errorMsg = error instanceof Error ? error.message : String(error)
      setProcessError(`Failed to ${operation}: ${errorMsg}`)
      logError(toError(error))
    }
  }

  // Latest-ref: lets the auto-action effect call the current closure without
  // adding handleSingleOperation (recreated every render) to its deps.
  const handleSingleOperationRef = useRef(handleSingleOperation)
  handleSingleOperationRef.current = handleSingleOperation

  // Auto-execute the action prop (/plugin uninstall X, /plugin enable X, etc.)
  // once auto-navigation has landed on plugin-details.
  useEffect(() => {
    if (
      viewState === 'plugin-details' &&
      selectedPlugin &&
      pendingAutoActionRef.current
    ) {
      const pending = pendingAutoActionRef.current
      pendingAutoActionRef.current = undefined
      void handleSingleOperationRef.current(pending)
    }
  }, [viewState, selectedPlugin])

  const handleToggle = React.useCallback(() => {
    if (selectedIndex >= filteredItems.length) return
    const item = filteredItems[selectedIndex]
    if (item?.type === 'flagged-plugin') return
    if (item?.type === 'plugin') {
      const pluginId = `${item.plugin.name}@${item.marketplace}`
      const isEnabled = getPluginEnabledInSettings(pluginId)
      // Omit scope — see handleSingleOperation's enable/disable comment.
      const { newPendingToggles, operation } = togglePluginInPending({
        pluginId,
        pendingToggles,
        isEnabled,
      })
      void runPluginToggle(operation, pluginId)
      setPendingToggles(newPendingToggles)
    } else if (item?.type === 'mcp') {
      void toggleMcpServer(item.client.name)
    }
  }, [selectedIndex, filteredItems, pendingToggles, toggleMcpServer])

  const handleAccept = React.useCallback(() => {
    if (selectedIndex >= filteredItems.length) return
    const item = filteredItems[selectedIndex]
    if (item?.type === 'plugin') {
      const state = pluginStates.find(
        s =>
          s.plugin.name === item.plugin.name &&
          s.marketplace === item.marketplace,
      )
      if (state) {
        setSelectedPlugin(state)
        setViewState('plugin-details')
        setDetailsMenuIndex(0)
        setProcessError(null)
      }
    } else if (item?.type === 'flagged-plugin') {
      setViewState({
        type: 'flagged-detail',
        plugin: {
          id: item.id,
          name: item.name,
          marketplace: item.marketplace,
          reason: item.reason,
          text: item.text,
          flaggedAt: item.flaggedAt,
        },
      })
      setProcessError(null)
    } else if (item?.type === 'failed-plugin') {
      setViewState({
        type: 'failed-plugin-details',
        plugin: {
          id: item.id,
          name: item.name,
          marketplace: item.marketplace,
          errors: item.errors,
          scope: item.scope,
        },
      })
      setDetailsMenuIndex(0)
      setProcessError(null)
    } else if (item?.type === 'mcp') {
      setViewState({ type: 'mcp-detail', client: item.client })
      setProcessError(null)
    }
  }, [selectedIndex, filteredItems, pluginStates])

  useKeybindings(
    {
      'select:previous': () => {
        if (selectedIndex === 0) {
          setIsSearchMode(true)
        } else {
          pagination.handleSelectionChange(selectedIndex - 1, setSelectedIndex)
        }
      },
      'select:next': () => {
        if (selectedIndex < filteredItems.length - 1) {
          pagination.handleSelectionChange(selectedIndex + 1, setSelectedIndex)
        }
      },
      'select:accept': handleAccept,
    },
    {
      context: 'Select',
      isActive: listSearchable && !isSearchMode,
    },
  )

  useKeybindings(
    { 'plugin:toggle': handleToggle },
    {
      context: 'Plugin',
      isActive: listSearchable && !isSearchMode,
    },
  )

  const handleFlaggedDismiss = React.useCallback(() => {
    if (typeof viewState !== 'object' || viewState.type !== 'flagged-detail')
      return
    removeFlaggedPluginById(viewState.plugin.id)
    setViewState('plugin-list')
  }, [viewState])

  useKeybindings(
    { 'select:accept': handleFlaggedDismiss },
    {
      context: 'Select',
      isActive:
        typeof viewState === 'object' && viewState.type === 'flagged-detail',
    },
  )

  const detailsMenuItems = React.useMemo(() => {
    if (viewState !== 'plugin-details' || !selectedPlugin) return []

    const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
    const isEnabled = getPluginEnabledInSettings(pluginId)
    const isBuiltin = isBuiltinPluginMarketplace(selectedPlugin.marketplace)

    const menuItems: Array<{ label: string; action: () => void }> = []

    menuItems.push({
      label: isEnabled ? 'Disable plugin' : 'Enable plugin',
      action: () =>
        void handleSingleOperation(isEnabled ? 'disable' : 'enable'),
    })

    if (!isBuiltin) {
      menuItems.push({
        label: selectedPlugin.pendingUpdate
          ? 'Unmark for update'
          : 'Mark for update',
        action: async () => {
          try {
            const localError = await checkIfLocalPlugin(
              selectedPlugin.plugin.name,
              selectedPlugin.marketplace,
            )

            if (localError) {
              setProcessError(localError)
              return
            }

            const newStates = [...pluginStates]
            const index = newStates.findIndex(
              s =>
                s.plugin.name === selectedPlugin.plugin.name &&
                s.marketplace === selectedPlugin.marketplace,
            )
            if (index !== -1) {
              newStates[index]!.pendingUpdate = !selectedPlugin.pendingUpdate
              setPluginStates(newStates)
              setSelectedPlugin({
                ...selectedPlugin,
                pendingUpdate: !selectedPlugin.pendingUpdate,
              })
            }
          } catch (error) {
            setProcessError(
              error instanceof Error
                ? error.message
                : 'Failed to check plugin update availability',
            )
          }
        },
      })

      if (selectedPluginHasMcpb) {
        menuItems.push({
          label: 'Configure',
          action: async () => {
            setIsLoadingConfig(true)
            try {
              const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
              const result = await loadMcpbConfiguration({
                plugin: selectedPlugin.plugin,
                pluginId,
              })
              if (result.kind === 'needs-config') {
                setConfigNeeded(result.result)
                setViewState('configuring')
              } else {
                setProcessError(result.message)
              }
            } finally {
              setIsLoadingConfig(false)
            }
          },
        })
      }

      if (
        selectedPlugin.plugin.manifest.userConfig &&
        Object.keys(selectedPlugin.plugin.manifest.userConfig).length > 0
      ) {
        menuItems.push({
          label: 'Configure options',
          action: () => {
            setViewState({
              type: 'configuring-options',
              schema: selectedPlugin.plugin.manifest.userConfig!,
            })
          },
        })
      }

      menuItems.push({
        label: 'Update now',
        action: () => void handleSingleOperation('update'),
      })

      menuItems.push({
        label: 'Uninstall',
        action: () => void handleSingleOperation('uninstall'),
      })
    }

    if (selectedPlugin.plugin.manifest.homepage) {
      menuItems.push({
        label: 'Open homepage',
        action: () => openPluginUrl(selectedPlugin.plugin.manifest.homepage!),
      })
    }

    if (selectedPlugin.plugin.manifest.repository) {
      menuItems.push({
        // Generic label — manifest.repository can be GitLab, Bitbucket,
        // Azure DevOps, etc. pluginDetailsHelpers.tsx:74 keeps
        // 'View on GitHub' because that path has an explicit isGitHub check.
        label: 'View repository',
        action: () => openPluginUrl(selectedPlugin.plugin.manifest.repository!),
      })
    }

    menuItems.push({
      label: 'Back to plugin list',
      action: () => {
        setViewState('plugin-list')
        setSelectedPlugin(null)
        setProcessError(null)
      },
    })

    return menuItems
  }, [viewState, selectedPlugin, selectedPluginHasMcpb, pluginStates])

  useKeybindings(
    {
      'select:previous': () => {
        if (detailsMenuIndex > 0) {
          setDetailsMenuIndex(detailsMenuIndex - 1)
        }
      },
      'select:next': () => {
        if (detailsMenuIndex < detailsMenuItems.length - 1) {
          setDetailsMenuIndex(detailsMenuIndex + 1)
        }
      },
      'select:accept': () => {
        if (detailsMenuItems[detailsMenuIndex]) {
          detailsMenuItems[detailsMenuIndex]!.action()
        }
      },
    },
    {
      context: 'Select',
      isActive: viewState === 'plugin-details' && !!selectedPlugin,
    },
  )

  useKeybindings(
    {
      'select:accept': () => {
        if (
          typeof viewState === 'object' &&
          viewState.type === 'failed-plugin-details'
        ) {
          void (async () => {
            setIsProcessing(true)
            setProcessError(null)
            const pluginId = viewState.plugin.id
            const pluginScope = viewState.plugin.scope as PluginScope
            const { success, message } = await removeFailedPlugin(
              pluginId,
              pluginScope,
            )
            if (success) {
              if (onManageComplete) {
                await onManageComplete()
              }
              setIsProcessing(false)
              // Return to list (don't setResult — that closes the whole dialog)
              setViewState('plugin-list')
            } else {
              setIsProcessing(false)
              setProcessError(message)
            }
          })()
        }
      },
    },
    {
      context: 'Select',
      isActive:
        typeof viewState === 'object' &&
        viewState.type === 'failed-plugin-details' &&
        true,
    },
  )

  // Confirm-project-uninstall: y/enter disables in settings.local.json, n/escape cancels
  useKeybindings(
    {
      'confirm:yes': () => {
        if (!selectedPlugin) return
        setIsProcessing(true)
        setProcessError(null)
        const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
        const outcome = disablePluginInLocalSettings(pluginId)
        if (!outcome.success) {
          setIsProcessing(false)
          setProcessError(outcome.message ?? 'Failed to write settings')
          return
        }
        setResult(
          `✓ Disabled ${selectedPlugin.plugin.name} in .freecode/freecode.local.json. Run /reload-plugins to apply.`,
        )
        if (onManageComplete) void onManageComplete()
        setParentViewState({ type: 'menu' })
      },
      'confirm:no': () => {
        setViewState('plugin-details')
        setProcessError(null)
      },
    },
    {
      context: 'Confirmation',
      isActive:
        viewState === 'confirm-project-uninstall' &&
        !!selectedPlugin &&
        !isProcessing,
    },
  )

  // Confirm-data-cleanup: y uninstalls + deletes data dir, n uninstalls + keeps,
  // esc cancels. Raw useInput because: (1) the Confirmation context maps
  // enter→confirm:yes, which would make Enter delete the data directory — a
  // destructive default the UI text ("y to delete · n to keep") doesn't
  // advertise; (2) unlike confirm-project-uninstall (which uses useKeybindings
  // where n and escape both map to confirm:no), here n and escape are DIFFERENT
  // actions (keep-data vs cancel), so this deliberately stays on raw useInput.
  // eslint-disable-next-line custom-rules/prefer-use-keybindings -- raw y/n/esc; Enter must not trigger destructive delete
  useInput(
    (input, key) => {
      if (!selectedPlugin) return
      const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
      const pluginScope = selectedPlugin.scope as PluginScope
      // Dialog is only reachable from the uninstall case (which guards on
      // isBuiltin), but TS can't track that across viewState transitions.
      if (!pluginScope || pluginScope === ('builtin' as PluginScope)) return
      const doUninstall = async (deleteDataDir: boolean) => {
        setIsProcessing(true)
        setProcessError(null)
        const outcome = await uninstallPluginWithDataOption({
          pluginId,
          pluginScope,
          deleteDataDir,
        })
        if (!outcome.success) {
          setIsProcessing(false)
          setProcessError(outcome.message)
          return
        }
        const suffix = deleteDataDir ? '' : ' · data preserved'
        setResult(`${figures.tick} ${outcome.message}${suffix}`)
        if (onManageComplete) void onManageComplete()
        setParentViewState({ type: 'menu' })
      }
      if (input === 'y' || input === 'Y') {
        void doUninstall(true)
      } else if (input === 'n' || input === 'N') {
        void doUninstall(false)
      } else if (key.escape) {
        setViewState('plugin-details')
        setProcessError(null)
      }
    },
    {
      isActive:
        typeof viewState === 'object' &&
        viewState.type === 'confirm-data-cleanup' &&
        !!selectedPlugin &&
        !isProcessing,
    },
  )

  React.useEffect(() => {
    setSelectedIndex(0)
  }, [searchQuery])

  // eslint-disable-next-line custom-rules/prefer-use-keybindings -- useInput needed for raw search mode text input
  useInput(
    (input, key) => {
      const keyIsNotCtrlOrMeta = !key.ctrl && !key.meta
      if (isSearchMode) {
        // Text input is handled by useSearchInput hook
        return
      }

      // Enter search mode with '/' or any printable character (except navigation keys)
      if (input === '/' && keyIsNotCtrlOrMeta) {
        setIsSearchMode(true)
        setSearchQuery('')
        setSelectedIndex(0)
      } else if (
        keyIsNotCtrlOrMeta &&
        input.length > 0 &&
        !/^\s+$/.test(input) &&
        input !== 'j' &&
        input !== 'k' &&
        input !== ' '
      ) {
        setIsSearchMode(true)
        setSearchQuery(input)
        setSelectedIndex(0)
      }
    },
    { isActive: listSearchable },
  )

  if (loading) {
    return <Text>Loading installed plugins…</Text>
  }

  if (unifiedItems.length === 0) {
    return (
      <Box flexDirection="column">
        <Box marginBottom={1}>
          <Text bold>Manage plugins</Text>
        </Box>
        <Text>No plugins installed.</Text>
        <Box marginTop={1}>
          <Text dimColor>Esc to go back</Text>
        </Box>
      </Box>
    )
  }

  if (
    typeof viewState === 'object' &&
    viewState.type === 'plugin-options' &&
    selectedPlugin
  ) {
    const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
    function finish(msg: string): void {
      setResult(msg)
      // Plugin is enabled regardless of whether config was saved or
      // skipped — onManageComplete → markPluginsChanged → the
      // persistent "run /reload-plugins" notice.
      if (onManageComplete) {
        void onManageComplete()
      }
      setParentViewState({ type: 'menu' })
    }
    return (
      <PluginOptionsFlow
        plugin={selectedPlugin.plugin}
        pluginId={pluginId}
        onDone={(outcome, detail) => {
          switch (outcome) {
            case 'configured':
              finish(
                `✓ Enabled and configured ${selectedPlugin.plugin.name}. Run /reload-plugins to apply.`,
              )
              break
            case 'skipped':
              finish(
                `✓ Enabled ${selectedPlugin.plugin.name}. Run /reload-plugins to apply.`,
              )
              break
            case 'error':
              finish(`Failed to save configuration: ${detail}`)
              break
          }
        }}
      />
    )
  }

  if (
    typeof viewState === 'object' &&
    viewState.type === 'configuring-options' &&
    selectedPlugin
  ) {
    const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
    return (
      <PluginOptionsDialog
        title={`Configure ${selectedPlugin.plugin.name}`}
        subtitle="Plugin options"
        configSchema={viewState.schema}
        initialValues={loadPluginOptions(pluginId)}
        onSave={values => {
          const outcome = savePluginConfiguration({
            pluginId,
            values,
            schema: viewState.schema,
          })
          if (outcome.success) {
            setResult(
              'Configuration saved. Run /reload-plugins for changes to take effect.',
            )
          } else {
            setProcessError(outcome.message ?? 'Failed to save configuration')
          }
          setViewState('plugin-details')
        }}
        onCancel={() => setViewState('plugin-details')}
      />
    )
  }

  if (viewState === 'configuring' && configNeeded && selectedPlugin) {
    const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`

    async function handleSave(config: UserConfigValues) {
      if (!configNeeded || !selectedPlugin) return

      const outcome = await saveMcpbConfiguration({
        plugin: selectedPlugin.plugin,
        pluginId,
        config,
      })

      if (outcome.kind === 'saved') {
        setProcessError(null)
        setConfigNeeded(null)
        setViewState('plugin-details')
        setResult(
          'Configuration saved. Run /reload-plugins for changes to take effect.',
        )
      } else {
        setProcessError(outcome.message)
        setViewState('plugin-details')
      }
    }

    function handleCancel() {
      setConfigNeeded(null)
      setViewState('plugin-details')
    }

    return (
      <PluginOptionsDialog
        title={`Configure ${configNeeded.manifest.name}`}
        subtitle={`Plugin: ${selectedPlugin.plugin.name}`}
        configSchema={configNeeded.configSchema}
        initialValues={configNeeded.existingConfig}
        onSave={handleSave}
        onCancel={handleCancel}
      />
    )
  }

  if (typeof viewState === 'object' && viewState.type === 'flagged-detail') {
    const fp = viewState.plugin
    return (
      <Box flexDirection="column">
        <Box>
          <Text bold>
            {fp.name} @ {fp.marketplace}
          </Text>
        </Box>

        <Box marginBottom={1}>
          <Text dimColor>Status: </Text>
          <Text color="error">Removed</Text>
        </Box>

        <Box marginBottom={1} flexDirection="column">
          <Text color="error">
            Removed from marketplace · reason: {fp.reason}
          </Text>
          <Text>{fp.text}</Text>
          <Text dimColor>
            Flagged on{' '}
            {fp.flaggedAt
              ? new Date(fp.flaggedAt).toLocaleDateString()
              : 'unknown'}
          </Text>
        </Box>

        <Box marginTop={1} flexDirection="column">
          <Box>
            <Text>{figures.pointer} </Text>
            <Text color="suggestion">Dismiss</Text>
          </Box>
        </Box>

        <Byline>
          <ConfigurableShortcutHint
            action="select:accept"
            context="Select"
            description="dismiss"
          />
          <ConfigurableShortcutHint
            action="confirm:no"
            context="Confirmation"
            description="back"
          />
        </Byline>
      </Box>
    )
  }

  // Confirm-project-uninstall: warn about shared .freecode/freecode.json,
  // offer to disable in freecode.local.json instead.
  if (viewState === 'confirm-project-uninstall' && selectedPlugin) {
    return (
      <Box flexDirection="column">
        <Text bold color="warning">
          {selectedPlugin.plugin.name} is enabled in .freecode/freecode.json
          (shared with your team)
        </Text>
        <Box marginTop={1} flexDirection="column">
          <Text>Disable it just for you in .freecode/freecode.local.json?</Text>
          <Text dimColor>
            This has the same effect as uninstalling, without affecting other
            contributors.
          </Text>
        </Box>
        {processError && (
          <Box marginTop={1}>
            <Text color="error">{processError}</Text>
          </Box>
        )}
        <Box marginTop={1}>
          {isProcessing ? (
            <Text dimColor>Disabling…</Text>
          ) : (
            <Byline>
              <ConfigurableShortcutHint
                action="confirm:yes"
                context="Confirmation"
                description="disable"
              />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="cancel"
              />
            </Byline>
          )}
        </Box>
      </Box>
    )
  }

  // Confirm-data-cleanup: prompt before deleting ${CLAUDE_PLUGIN_DATA} dir
  if (
    typeof viewState === 'object' &&
    viewState.type === 'confirm-data-cleanup' &&
    selectedPlugin
  ) {
    return (
      <Box flexDirection="column">
        <Text bold>
          {selectedPlugin.plugin.name} has {viewState.size.human} of persistent
          data
        </Text>
        <Box marginTop={1} flexDirection="column">
          <Text>Delete it along with the plugin?</Text>
          <Text dimColor>
            {pluginDataDirPath(
              `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`,
            )}
          </Text>
        </Box>
        {processError && (
          <Box marginTop={1}>
            <Text color="error">{processError}</Text>
          </Box>
        )}
        <Box marginTop={1}>
          {isProcessing ? (
            <Text dimColor>Uninstalling…</Text>
          ) : (
            <Text>
              <Text bold>y</Text> to delete · <Text bold>n</Text> to keep ·{' '}
              <Text bold>esc</Text> to cancel
            </Text>
          )}
        </Box>
      </Box>
    )
  }

  if (viewState === 'plugin-details' && selectedPlugin) {
    const pluginId = `${selectedPlugin.plugin.name}@${selectedPlugin.marketplace}`
    const isEnabled = getPluginEnabledInSettings(pluginId)

    const filteredPluginErrors = getPluginErrorsForPlugin(
      pluginErrors,
      selectedPlugin.plugin,
      pluginId,
    )
    const pluginErrorsSection =
      filteredPluginErrors.length === 0 ? null : (
        <Box flexDirection="column" marginBottom={1}>
          <Text bold color="error">
            {filteredPluginErrors.length}{' '}
            {plural(filteredPluginErrors.length, 'error')}:
          </Text>
          {filteredPluginErrors.map((error, i) => {
            const guidance = getErrorGuidance(error)
            return (
              <Box key={i} flexDirection="column" marginLeft={2}>
                <Text color="error">{formatErrorMessage(error)}</Text>
                {guidance && (
                  <Text dimColor italic>
                    {figures.arrowRight} {guidance}
                  </Text>
                )}
              </Box>
            )
          })}
        </Box>
      )

    return (
      <Box flexDirection="column">
        <Box>
          <Text bold>
            {selectedPlugin.plugin.name} @ {selectedPlugin.marketplace}
          </Text>
        </Box>

        <Box>
          <Text dimColor>Scope: </Text>
          <Text>{selectedPlugin.scope || 'user'}</Text>
        </Box>

        {selectedPlugin.plugin.manifest.version && (
          <Box>
            <Text dimColor>Version: </Text>
            <Text>{selectedPlugin.plugin.manifest.version}</Text>
          </Box>
        )}

        {selectedPlugin.plugin.manifest.description && (
          <Box marginBottom={1}>
            <Text>{selectedPlugin.plugin.manifest.description}</Text>
          </Box>
        )}

        {selectedPlugin.plugin.manifest.author && (
          <Box>
            <Text dimColor>Author: </Text>
            <Text>{selectedPlugin.plugin.manifest.author.name}</Text>
          </Box>
        )}

        <Box marginBottom={1}>
          <Text dimColor>Status: </Text>
          <Text color={isEnabled ? 'success' : 'warning'}>
            {isEnabled ? 'Enabled' : 'Disabled'}
          </Text>
          {selectedPlugin.pendingUpdate && (
            <Text color="suggestion"> · Marked for update</Text>
          )}
        </Box>

        <PluginComponentsDisplay
          plugin={selectedPlugin.plugin}
          marketplace={selectedPlugin.marketplace}
        />

        {pluginErrorsSection}

        <Box marginTop={1} flexDirection="column">
          {detailsMenuItems.map((item, index) => {
            const isSelected = index === detailsMenuIndex

            return (
              <Box key={index}>
                {isSelected && <Text>{figures.pointer} </Text>}
                {!isSelected && <Text>{'  '}</Text>}
                <Text
                  bold={isSelected}
                  color={
                    item.label.includes('Uninstall')
                      ? 'error'
                      : item.label.includes('Update')
                        ? 'suggestion'
                        : undefined
                  }
                >
                  {item.label}
                </Text>
              </Box>
            )
          })}
        </Box>

        {isProcessing && (
          <Box marginTop={1}>
            <Text>Processing…</Text>
          </Box>
        )}

        {processError && (
          <Box marginTop={1}>
            <Text color="error">{processError}</Text>
          </Box>
        )}

        <Box marginTop={1}>
          <Text dimColor italic>
            <Byline>
              <ConfigurableShortcutHint
                action="select:previous"
                context="Select"
                description="navigate"
              />
              <ConfigurableShortcutHint
                action="select:accept"
                context="Select"
                description="select"
              />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="back"
              />
            </Byline>
          </Text>
        </Box>
      </Box>
    )
  }

  if (
    typeof viewState === 'object' &&
    viewState.type === 'failed-plugin-details'
  ) {
    const failedPlugin = viewState.plugin

    const firstError = failedPlugin.errors[0]
    const errorMessage = firstError
      ? formatErrorMessage(firstError)
      : 'Failed to load'

    return (
      <Box flexDirection="column">
        <Text>
          <Text bold>{failedPlugin.name}</Text>
          <Text dimColor> @ {failedPlugin.marketplace}</Text>
          <Text dimColor> ({failedPlugin.scope})</Text>
        </Text>
        <Text color="error">{errorMessage}</Text>

        <Box marginTop={1}>
          <Text color="suggestion">{figures.pointer} </Text>
          <Text bold>Remove</Text>
        </Box>

        {isProcessing && <Text>Processing…</Text>}
        {processError && <Text color="error">{processError}</Text>}

        <Box marginTop={1}>
          <Text dimColor italic>
            <Byline>
              <ConfigurableShortcutHint
                action="select:accept"
                context="Select"
                description="remove"
              />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="back"
              />
            </Byline>
          </Text>
        </Box>
      </Box>
    )
  }

  if (typeof viewState === 'object' && viewState.type === 'mcp-detail') {
    const client = viewState.client
    const serverToolsCount = getMcpServerToolsCount(mcpTools, client.name)

    const handleMcpViewTools = () => {
      setViewState({ type: 'mcp-tools', client })
    }

    const handleMcpCancel = () => {
      setViewState('plugin-list')
    }

    const handleMcpComplete = (result?: string) => {
      if (result) {
        setResult(result)
      }
      setViewState('plugin-list')
    }

    const info = buildMcpServerInfoForView(client)
    if (info.kind === 'stdio') {
      return (
        <MCPStdioServerMenu
          server={info.server}
          serverToolsCount={serverToolsCount}
          onViewTools={handleMcpViewTools}
          onCancel={handleMcpCancel}
          onComplete={handleMcpComplete}
          borderless
        />
      )
    }
    if (info.kind === 'remote') {
      return (
        <MCPRemoteServerMenu
          server={info.server}
          serverToolsCount={serverToolsCount}
          onViewTools={handleMcpViewTools}
          onCancel={handleMcpCancel}
          onComplete={handleMcpComplete}
          borderless
        />
      )
    }

    // Fallback - shouldn't happen but handle gracefully
    setViewState('plugin-list')
    return null
  }

  if (typeof viewState === 'object' && viewState.type === 'mcp-tools') {
    const client = viewState.client
    const info = buildMcpServerInfoForView(client)
    if (info.kind === 'unsupported') {
      // sdk / sse-ide / ws-ide have no tool-list representation.
      setViewState('plugin-list')
      return null
    }

    return (
      <MCPToolListView
        server={info.server}
        onSelectTool={(tool: Tool) => {
          setViewState({ type: 'mcp-tool-detail', client, tool })
        }}
        onBack={() => setViewState({ type: 'mcp-detail', client })}
      />
    )
  }

  if (typeof viewState === 'object' && viewState.type === 'mcp-tool-detail') {
    const { client, tool } = viewState
    const info = buildMcpServerInfoForView(client)
    if (info.kind === 'unsupported') {
      // sdk / sse-ide / ws-ide have no tool-detail representation.
      setViewState('plugin-list')
      return null
    }

    return (
      <MCPToolDetailView
        tool={tool}
        server={info.server}
        onBack={() => setViewState({ type: 'mcp-tools', client })}
      />
    )
  }

  const visibleItems = pagination.getVisibleItems(filteredItems)

  return (
    <Box
      flexDirection="column"
      // Dispatch target for search editing: useSearchInput's handleKeyDown
      // runs here (before useInput listeners) and self-gates on isActive.
      tabIndex={0}
      autoFocus
      onKeyDown={searchInputKeyDown}
    >
      <Box marginBottom={1}>
        <SearchBox
          query={searchQuery}
          isFocused={isSearchMode}
          isTerminalFocused={isTerminalFocused}
          width={terminalWidth - 4}
          cursorOffset={searchCursorOffset}
        />
      </Box>

      {filteredItems.length === 0 && searchQuery && (
        <Box marginBottom={1}>
          <Text dimColor>No items match &quot;{searchQuery}&quot;</Text>
        </Box>
      )}

      {pagination.scrollPosition.canScrollUp && (
        <Box>
          <Text dimColor> {figures.arrowUp} more above</Text>
        </Box>
      )}

      {visibleItems.map((item, visibleIndex) => {
        const actualIndex = pagination.toActualIndex(visibleIndex)
        const isSelected = actualIndex === selectedIndex && !isSearchMode

        const prevItem =
          visibleIndex > 0 ? visibleItems[visibleIndex - 1] : null
        const showScopeHeader = !prevItem || prevItem.scope !== item.scope

        return (
          <React.Fragment key={item.id}>
            {showScopeHeader && (
              <Box marginTop={visibleIndex > 0 ? 1 : 0} paddingLeft={2}>
                <Text
                  dimColor={item.scope !== 'flagged'}
                  color={item.scope === 'flagged' ? 'warning' : undefined}
                  bold={item.scope === 'flagged'}
                >
                  {getManagePluginsScopeLabel(item.scope)}
                </Text>
              </Box>
            )}
            <UnifiedInstalledCell item={item} isSelected={isSelected} />
          </React.Fragment>
        )
      })}

      {pagination.scrollPosition.canScrollDown && (
        <Box>
          <Text dimColor> {figures.arrowDown} more below</Text>
        </Box>
      )}

      <Box marginTop={1} marginLeft={1}>
        <Text dimColor italic>
          <Byline>
            <Text>type to search</Text>
            <ConfigurableShortcutHint
              action="plugin:toggle"
              context="Plugin"
              description="toggle"
            />
            <ConfigurableShortcutHint
              action="select:accept"
              context="Select"
              description="details"
            />
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Confirmation"
              description="back"
            />
          </Byline>
        </Text>
      </Box>

      {pendingToggles.size > 0 && (
        <Box marginLeft={1}>
          <Text dimColor italic>
            Run /reload-plugins to apply changes
          </Text>
        </Box>
      )}
    </Box>
  )
}
