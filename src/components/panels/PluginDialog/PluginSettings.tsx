/**
 * Host-agnostic /plugin settings dialog: renders from neutral props —
 * MCP clients/tools, plugin errors and marketplace installation status come in
 * as data, and the two store write-backs (mark-plugins-changed, marketplace
 * error resolution) go out as typed callbacks. The REPL host adapter
 * (commands/plugin/PluginSettings.tsx) reads the AppState slices and wires
 * the callbacks with the byte-identical updaters.
 */

import figures from 'figures'
import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { ConfigurableShortcutHint } from '../../../components/ConfigurableShortcutHint.js'
import { Byline } from '../../../components/design-system/Byline.js'
import { Pane } from '../../../components/design-system/Pane.js'
import { Tab, Tabs } from '../../../components/design-system/Tabs.js'
import { useExitOnCtrlCDWithKeybindings } from '../../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../../../ink.js'
import {
  useKeybinding,
  useKeybindings,
} from '../../../keybindings/useKeybinding.js'
import type { MCPServerConnection } from '../../../services/mcp/types.js'
import type { Tool } from '../../../Tool.js'
import type { PluginError } from '../../../types/plugin.js'
import { AddMarketplace } from '../../../commands/plugin/AddMarketplace.js'
import { BrowseMarketplace } from '../../../commands/plugin/BrowseMarketplace.js'
import { DiscoverPlugins } from '../../../commands/plugin/DiscoverPlugins.js'
import { ManageMarketplaces } from '../../../commands/plugin/ManageMarketplaces.js'
import { ManagePlugins } from './ManagePlugins.js'
import type {
  PluginSettingsProps,
  ViewState,
} from '../../../commands/plugin/types.js'
import { ValidatePlugin } from '../../../commands/plugin/ValidatePlugin.js'
import {
  buildPluginErrorDisplayRows,
  getPluginErrorsTabTitle,
  getPluginSettingsRoute,
  loadMarketplaceListMessage,
  loadMarketplaceLoadFailures,
  removeExtraMarketplace,
  removeInstalledMarketplace,
  type ErrorRowAction,
  type PluginSettingsTabId as TabId,
} from './pluginSettingsModel.js'

/**
 * Neutral mirror of the AppState `plugins.installationStatus` slice — background
 * marketplace/plugin install progress reported by the host.
 */
export type PluginInstallationStatusProp = {
  marketplaces: Array<{
    name: string
    status: 'pending' | 'installing' | 'installed' | 'failed'
    error?: string
  }>
  plugins: Array<{
    id: string
    name: string
    status: 'pending' | 'installing' | 'installed' | 'failed'
    error?: string
  }>
}

export type PluginSettingsDialogProps = PluginSettingsProps & {
  mcpClients: MCPServerConnection[]
  mcpTools: Tool[]
  pluginErrors: PluginError[]
  installationStatus: PluginInstallationStatusProp
  /**
   * Host-side write-back: marks plugin state on disk as stale (needsRefresh) so
   * /reload-plugins picks up the change.
   */
  onMarkPluginsChanged: () => void
  /**
   * Host-side write-back after an extraKnownMarketplace entry has been removed
   * from settings: clears that marketplace's errors and install-status rows.
   */
  onMarketplaceErrorResolved: (marketplaceName: string) => void
}

function MarketplaceList({
  onComplete,
}: {
  onComplete: (result?: string) => void
}): React.ReactNode {
  useEffect(() => {
    void loadMarketplaceListMessage().then(onComplete)
  }, [onComplete])

  return <Text>Loading marketplaces...</Text>
}

function ErrorsTabContent({
  setViewState,
  setActiveTab,
  markPluginsChanged,
  errors,
  installationStatus,
  onMarketplaceErrorResolved,
}: {
  setViewState: (state: ViewState) => void
  setActiveTab: (tab: TabId) => void
  markPluginsChanged: () => void
  errors: PluginError[]
  installationStatus: PluginInstallationStatusProp
  onMarketplaceErrorResolved: (marketplaceName: string) => void
}): React.ReactNode {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [marketplaceLoadFailures, setMarketplaceLoadFailures] = useState<
    Array<{ name: string; error: string }>
  >([])

  useEffect(() => {
    void loadMarketplaceLoadFailures().then(setMarketplaceLoadFailures)
  }, [])

  const rows = buildPluginErrorDisplayRows({
    errors,
    installationStatus,
    marketplaceLoadFailures,
  })

  useKeybinding(
    'confirm:no',
    () => {
      setViewState({ type: 'menu' })
    },
    { context: 'Confirmation' },
  )

  const handleSelect = () => {
    const row = rows[selectedIndex]
    if (!row) return
    const { action } = row
    switch (action.kind) {
      case 'navigate':
        setActiveTab(action.tab)
        setViewState(action.viewState)
        break
      case 'remove-extra-marketplace': {
        const scopes = action.sources.map(s => s.scope).join(', ')
        removeExtraMarketplace(action.name, action.sources)
        // Synchronously clear all stale state for this marketplace so the UI
        // updates glitch-free. markPluginsChanged only sets needsRefresh —
        // it does not refresh plugins.errors, so this is the authoritative
        // cleanup until the user runs /reload-plugins.
        onMarketplaceErrorResolved(action.name)
        setActionMessage(
          `${figures.tick} Removed "${action.name}" from ${scopes} settings`,
        )
        markPluginsChanged()
        break
      }
      case 'remove-installed-marketplace': {
        void (async () => {
          try {
            await removeInstalledMarketplace(action.name)
            setMarketplaceLoadFailures(prev =>
              prev.filter(f => f.name !== action.name),
            )
            setActionMessage(
              `${figures.tick} Removed marketplace "${action.name}"`,
            )
            markPluginsChanged()
          } catch (err) {
            setActionMessage(
              `Failed to remove "${action.name}": ${err instanceof Error ? err.message : String(err)}`,
            )
          }
        })()
        break
      }
      case 'none':
        break
    }
  }

  useKeybindings(
    {
      'select:previous': () => setSelectedIndex(prev => Math.max(0, prev - 1)),
      'select:next': () =>
        setSelectedIndex(prev => Math.min(rows.length - 1, prev + 1)),
      'select:accept': handleSelect,
    },
    { context: 'Select', isActive: rows.length > 0 },
  )

  const clampedIndex = Math.min(selectedIndex, Math.max(0, rows.length - 1))
  if (clampedIndex !== selectedIndex) {
    setSelectedIndex(clampedIndex)
  }

  const selectedAction = rows[clampedIndex]?.action
  const hasAction = selectedAction && selectedAction.kind !== 'none'

  if (rows.length === 0) {
    return (
      <Box flexDirection="column">
        <Box marginLeft={1}>
          <Text dimColor>No plugin errors</Text>
        </Box>
        <Box marginTop={1}>
          <Text dimColor italic>
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Confirmation"
              description="back"
            />
          </Text>
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      {rows.map((row, idx) => {
        const isSelected = idx === clampedIndex
        return (
          <Box key={idx} marginLeft={1} flexDirection="column" marginBottom={1}>
            <Text>
              <Text color={isSelected ? 'suggestion' : 'error'}>
                {isSelected ? figures.pointer : figures.cross}{' '}
              </Text>
              <Text bold={isSelected}>{row.label}</Text>
              {row.scope && <Text dimColor> ({row.scope})</Text>}
            </Text>
            <Box marginLeft={3}>
              <Text color="error">{row.message}</Text>
            </Box>
            {row.guidance && (
              <Box marginLeft={3}>
                <Text dimColor italic>
                  {row.guidance}
                </Text>
              </Box>
            )}
          </Box>
        )
      })}

      {actionMessage && (
        <Box marginTop={1} marginLeft={1}>
          <Text color="claude">{actionMessage}</Text>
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
            {hasAction && (
              <ConfigurableShortcutHint
                action="select:accept"
                context="Select"
                description="resolve"
              />
            )}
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

export function PluginSettings({
  onComplete,
  args,
  mcpClients,
  mcpTools,
  pluginErrors,
  installationStatus,
  onMarkPluginsChanged: markPluginsChanged,
  onMarketplaceErrorResolved,
}: PluginSettingsDialogProps): React.ReactNode {
  const { initialViewState, initialTab, cliMode } = getPluginSettingsRoute(args)
  const [viewState, setViewState] = useState<ViewState>(initialViewState)
  const [activeTab, setActiveTab] = useState<TabId>(initialTab)
  const [inputValue, setInputValue] = useState(
    viewState.type === 'add-marketplace' ? viewState.initialValue || '' : '',
  )
  const [cursorOffset, setCursorOffset] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [childSearchActive, setChildSearchActive] = useState(false)

  const errorsTabTitle = getPluginErrorsTabTitle(
    pluginErrors,
    installationStatus,
  )

  const exitState = useExitOnCtrlCDWithKeybindings()

  const handleTabChange = useCallback((tabId: string) => {
    const tab = tabId as TabId
    setActiveTab(tab)
    setError(null)
    switch (tab) {
      case 'discover':
        setViewState({ type: 'discover-plugins' })
        break
      case 'installed':
        setViewState({ type: 'manage-plugins' })
        break
      case 'marketplaces':
        setViewState({ type: 'manage-marketplaces' })
        break
      case 'errors':
        // No viewState change needed — ErrorsTabContent renders inside <Tab id="errors">
        break
    }
  }, [])

  // Handle exiting when child components set viewState to 'menu'.
  // Child components typically set BOTH setResult(msg) and setParentViewState
  // ({type:'menu'}) — both effects fire on the same render. Only close via this
  // path when there's no result, otherwise the result effect (below) handles
  // the close AND delivers the message to the transcript.
  useEffect(() => {
    if (viewState.type === 'menu' && !result) {
      onComplete()
    }
  }, [viewState.type, result, onComplete])

  // Sync activeTab when viewState changes to a different tab's content
  // This handles cases like AddMarketplace navigating to browse-marketplace
  useEffect(() => {
    if (viewState.type === 'browse-marketplace' && activeTab !== 'discover') {
      setActiveTab('discover')
    }
  }, [viewState.type, activeTab])

  // Handle escape key for add-marketplace mode only
  // Other tabbed views handle escape in their own components
  const handleAddMarketplaceEscape = useCallback(() => {
    setActiveTab('marketplaces')
    setViewState({ type: 'manage-marketplaces' })
    setInputValue('')
    setError(null)
  }, [])

  useKeybinding('confirm:no', handleAddMarketplaceEscape, {
    context: 'Settings',
    isActive: viewState.type === 'add-marketplace',
  })

  useEffect(() => {
    if (result) {
      onComplete(result)
    }
  }, [result, onComplete])

  useEffect(() => {
    if (viewState.type === 'help') {
      onComplete()
    }
  }, [viewState.type, onComplete])

  if (viewState.type === 'help') {
    return (
      <Box flexDirection="column">
        <Text bold>Plugin Command Usage:</Text>
        <Text> </Text>
        <Text dimColor>Installation:</Text>
        <Text> /plugin install - Browse and install plugins</Text>
        <Text>
          {' '}
          /plugin install &lt;marketplace&gt; - Install from specific
          marketplace
        </Text>
        <Text> /plugin install &lt;plugin&gt; - Install specific plugin</Text>
        <Text>
          {' '}
          /plugin install &lt;plugin&gt;@&lt;market&gt; - Install plugin from
          marketplace
        </Text>
        <Text> </Text>
        <Text dimColor>Management:</Text>
        <Text> /plugin manage - Manage installed plugins</Text>
        <Text> /plugin enable &lt;plugin&gt; - Enable a plugin</Text>
        <Text> /plugin disable &lt;plugin&gt; - Disable a plugin</Text>
        <Text> /plugin uninstall &lt;plugin&gt; - Uninstall a plugin</Text>
        <Text> </Text>
        <Text dimColor>Marketplaces:</Text>
        <Text> /plugin marketplace - Marketplace management menu</Text>
        <Text> /plugin marketplace add - Add a marketplace</Text>
        <Text>
          {' '}
          /plugin marketplace add &lt;path/url&gt; - Add marketplace directly
        </Text>
        <Text> /plugin marketplace update - Update marketplaces</Text>
        <Text>
          {' '}
          /plugin marketplace update &lt;name&gt; - Update specific marketplace
        </Text>
        <Text> /plugin marketplace remove - Remove a marketplace</Text>
        <Text>
          {' '}
          /plugin marketplace remove &lt;name&gt; - Remove specific marketplace
        </Text>
        <Text> /plugin marketplace list - List all marketplaces</Text>
        <Text> </Text>
        <Text dimColor>Validation:</Text>
        <Text>
          {' '}
          /plugin validate &lt;path&gt; - Validate a manifest file or directory
        </Text>
        <Text> </Text>
        <Text dimColor>Other:</Text>
        <Text> /plugin - Main plugin menu</Text>
        <Text> /plugin help - Show this help</Text>
        <Text> /plugins - Alias for /plugin</Text>
      </Box>
    )
  }

  if (viewState.type === 'validate') {
    return <ValidatePlugin onComplete={onComplete} path={viewState.path} />
  }

  if (viewState.type === 'marketplace-menu') {
    setViewState({ type: 'menu' })
    return null
  }

  if (viewState.type === 'marketplace-list') {
    return <MarketplaceList onComplete={onComplete} />
  }

  if (viewState.type === 'add-marketplace') {
    return (
      <AddMarketplace
        inputValue={inputValue}
        setInputValue={setInputValue}
        cursorOffset={cursorOffset}
        setCursorOffset={setCursorOffset}
        error={error}
        setError={setError}
        result={result}
        setResult={setResult}
        setViewState={setViewState}
        onAddComplete={markPluginsChanged}
        cliMode={cliMode}
      />
    )
  }
  return (
    <Pane color="suggestion">
      <Tabs
        title="Plugins"
        selectedTab={activeTab}
        onTabChange={handleTabChange}
        color="suggestion"
        disableNavigation={childSearchActive}
      >
        <Tab id="discover" title="Discover">
          {viewState.type === 'browse-marketplace' ? (
            <BrowseMarketplace
              error={error}
              setError={setError}
              result={result}
              setResult={setResult}
              setViewState={setViewState}
              onInstallComplete={markPluginsChanged}
              targetMarketplace={viewState.targetMarketplace}
              targetPlugin={viewState.targetPlugin}
            />
          ) : (
            <DiscoverPlugins
              error={error}
              setError={setError}
              result={result}
              setResult={setResult}
              setViewState={setViewState}
              onInstallComplete={markPluginsChanged}
              onSearchModeChange={setChildSearchActive}
              targetPlugin={
                viewState.type === 'discover-plugins'
                  ? viewState.targetPlugin
                  : undefined
              }
            />
          )}
        </Tab>
        <Tab id="installed" title="Installed">
          <ManagePlugins
            setViewState={setViewState}
            setResult={setResult}
            onManageComplete={markPluginsChanged}
            onSearchModeChange={setChildSearchActive}
            mcpClients={mcpClients}
            mcpTools={mcpTools}
            pluginErrors={pluginErrors}
            targetPlugin={
              viewState.type === 'manage-plugins'
                ? viewState.targetPlugin
                : undefined
            }
            targetMarketplace={
              viewState.type === 'manage-plugins'
                ? viewState.targetMarketplace
                : undefined
            }
            action={
              viewState.type === 'manage-plugins' ? viewState.action : undefined
            }
          />
        </Tab>
        <Tab id="marketplaces" title="Marketplaces">
          <ManageMarketplaces
            setViewState={setViewState}
            error={error}
            setError={setError}
            setResult={setResult}
            exitState={exitState}
            onManageComplete={markPluginsChanged}
            targetMarketplace={
              viewState.type === 'manage-marketplaces'
                ? viewState.targetMarketplace
                : undefined
            }
            action={
              viewState.type === 'manage-marketplaces'
                ? viewState.action
                : undefined
            }
          />
        </Tab>
        <Tab id="errors" title={errorsTabTitle}>
          <ErrorsTabContent
            setViewState={setViewState}
            setActiveTab={setActiveTab}
            markPluginsChanged={markPluginsChanged}
            errors={pluginErrors}
            installationStatus={installationStatus}
            onMarketplaceErrorResolved={onMarketplaceErrorResolved}
          />
        </Tab>
      </Tabs>
    </Pane>
  )
}
