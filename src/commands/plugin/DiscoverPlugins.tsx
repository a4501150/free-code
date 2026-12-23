import figures from 'figures'
import * as React from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ConfigurableShortcutHint } from '../../components/ConfigurableShortcutHint.js'
import { Byline } from '../../components/design-system/Byline.js'
import { SearchBox } from '../../components/SearchBox.js'
import { useSearchInput } from '../../hooks/useSearchInput.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- useInput needed for raw search mode text input
import { Box, Text, useInput, useTerminalFocus } from '../../ink.js'
import {
  useKeybinding,
  useKeybindings,
} from '../../keybindings/useKeybinding.js'
import type { LoadedPlugin } from '../../types/plugin.js'
import type { EmptyMarketplaceReason } from '../../utils/plugins/marketplaceHelpers.js'
import { plural } from '../../utils/stringUtils.js'
import { truncateToWidth } from '../../utils/truncate.js'
import { PluginOptionsFlow } from './PluginOptionsFlow.js'
import { PluginTrustWarning } from './PluginTrustWarning.js'
import {
  buildPluginDetailsMenuOptions,
  extractGitHubRepo,
  type InstallablePlugin,
} from './pluginDetailsHelpers.js'
import {
  filterInstallablePlugins,
  formatPluginOptionsDoneMessage,
  getEmptyMarketplaceMessageLines,
  getPluginDetailsExternalUrl,
  getPluginDetailsInstallScope,
  getPluginInstallCountLabel,
  installSelectedPluginsFromMarketplace,
  installSinglePluginFromMarketplace,
  isCommunityManagedPlugin,
  loadDiscoverPluginsData,
  openPluginExternalUrl,
} from './pluginMarketplaceModel.js'
import type { ViewState as ParentViewState } from './types.js'
import { usePagination } from './usePagination.js'

type Props = {
  error: string | null
  setError: (error: string | null) => void
  result: string | null
  setResult: (result: string | null) => void
  setViewState: (state: ParentViewState) => void
  onInstallComplete?: () => void | Promise<void>
  onSearchModeChange?: (isActive: boolean) => void
  targetPlugin?: string
}

type ViewState =
  | 'plugin-list'
  | 'plugin-details'
  | { type: 'plugin-options'; plugin: LoadedPlugin; pluginId: string }

export function DiscoverPlugins({
  error,
  setError,
  result: _result,
  setResult,
  setViewState: setParentViewState,
  onInstallComplete,
  onSearchModeChange,
  targetPlugin,
}: Props): React.ReactNode {
  const [viewState, setViewState] = useState<ViewState>('plugin-list')
  const [selectedPlugin, setSelectedPlugin] =
    useState<InstallablePlugin | null>(null)

  const [availablePlugins, setAvailablePlugins] = useState<InstallablePlugin[]>(
    [],
  )
  const [loading, setLoading] = useState(true)
  const [installCounts, setInstallCounts] = useState<Map<
    string,
    number
  > | null>(null)

  const [isSearchMode, setIsSearchModeRaw] = useState(false)
  const setIsSearchMode = useCallback(
    (active: boolean) => {
      setIsSearchModeRaw(active)
      onSearchModeChange?.(active)
    },
    [onSearchModeChange],
  )
  // Search input only exists on the list view, so search mode must never
  // outlive that view — otherwise the keydown handler that clears/exits
  // search unmounts and the dialog stops responding to keys.
  const listSearchable =
    viewState === 'plugin-list' &&
    !loading &&
    !error &&
    availablePlugins.length > 0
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
  const isTerminalFocused = useTerminalFocus()
  const { columns: terminalWidth } = useTerminalSize()

  const filteredPlugins = useMemo(
    () => filterInstallablePlugins(availablePlugins, searchQuery),
    [availablePlugins, searchQuery],
  )

  const [selectedIndex, setSelectedIndex] = useState(0)
  const [selectedForInstall, setSelectedForInstall] = useState<Set<string>>(
    new Set(),
  )
  const [installingPlugins, setInstallingPlugins] = useState<Set<string>>(
    new Set(),
  )

  const pagination = usePagination<InstallablePlugin>({
    totalItems: filteredPlugins.length,
    selectedIndex,
  })

  useEffect(() => {
    setSelectedIndex(0)
  }, [searchQuery])

  const [detailsMenuIndex, setDetailsMenuIndex] = useState(0)
  const [isInstalling, setIsInstalling] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)

  const [warning, setWarning] = useState<string | null>(null)

  const [emptyReason, setEmptyReason] = useState<EmptyMarketplaceReason | null>(
    null,
  )

  useEffect(() => {
    let cancelled = false
    void loadDiscoverPluginsData({ targetPlugin }).then(outcome => {
      if (cancelled) return
      if (outcome.installCounts !== undefined) {
        setInstallCounts(outcome.installCounts)
      }
      setAvailablePlugins(outcome.plugins)
      if (outcome.emptyReason !== undefined) {
        setEmptyReason(outcome.emptyReason)
      }
      if (outcome.warning) {
        setWarning(outcome.warning)
      }
      if (outcome.selectedPlugin) {
        setSelectedPlugin(outcome.selectedPlugin)
      }
      if (outcome.viewState) {
        setViewState(outcome.viewState)
      }
      if (outcome.error) {
        setError(outcome.error)
      }
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [setError, targetPlugin])

  const installSelectedPlugins = async () => {
    if (selectedForInstall.size === 0) return

    const pluginsToInstall = availablePlugins.filter(p =>
      selectedForInstall.has(p.pluginId),
    )

    setInstallingPlugins(new Set(pluginsToInstall.map(p => p.pluginId)))

    const outcome =
      await installSelectedPluginsFromMarketplace(pluginsToInstall)

    setInstallingPlugins(new Set())
    setSelectedForInstall(new Set())

    if (outcome.resultMessage) {
      setResult(outcome.resultMessage)
    }
    if (outcome.errorMessage) {
      setError(outcome.errorMessage)
    }

    if (outcome.successCount > 0) {
      if (onInstallComplete) {
        await onInstallComplete()
      }
    }

    setParentViewState({ type: 'menu' })
  }

  const handleSinglePluginInstall = async (
    plugin: InstallablePlugin,
    scope: 'user' | 'project' | 'local' = 'user',
  ) => {
    setIsInstalling(true)
    setInstallError(null)

    const outcome = await installSinglePluginFromMarketplace(plugin, scope)

    if (outcome.ok) {
      if (outcome.loaded) {
        setIsInstalling(false)
        setViewState({
          type: 'plugin-options',
          plugin: outcome.loaded,
          pluginId: plugin.pluginId,
        })
        return
      }
      setResult(outcome.message)
      if (onInstallComplete) {
        await onInstallComplete()
      }
      setParentViewState({ type: 'menu' })
    } else {
      setIsInstalling(false)
      setInstallError(outcome.error)
    }
  }

  useEffect(() => {
    if (error) {
      setResult(error)
    }
  }, [error, setResult])

  useKeybinding(
    'confirm:no',
    () => {
      setViewState('plugin-list')
      setSelectedPlugin(null)
    },
    {
      context: 'Confirmation',
      isActive: viewState === 'plugin-details',
    },
  )

  useKeybinding(
    'confirm:no',
    () => {
      setParentViewState({ type: 'menu' })
    },
    {
      context: 'Confirmation',
      isActive: viewState === 'plugin-list' && !isSearchMode,
    },
  )

  useInput(
    (input, _key) => {
      const keyIsNotCtrlOrMeta = !_key.ctrl && !_key.meta
      if (!isSearchMode) {
        if (input === '/' && keyIsNotCtrlOrMeta) {
          setIsSearchMode(true)
          setSearchQuery('')
        } else if (
          keyIsNotCtrlOrMeta &&
          input.length > 0 &&
          !/^\s+$/.test(input) &&
          input !== 'j' &&
          input !== 'k' &&
          input !== 'i'
        ) {
          setIsSearchMode(true)
          setSearchQuery(input)
        }
      }
    },
    { isActive: listSearchable },
  )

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
        if (selectedIndex < filteredPlugins.length - 1) {
          pagination.handleSelectionChange(selectedIndex + 1, setSelectedIndex)
        }
      },
      'select:accept': () => {
        if (
          selectedIndex === filteredPlugins.length &&
          selectedForInstall.size > 0
        ) {
          void installSelectedPlugins()
        } else if (selectedIndex < filteredPlugins.length) {
          const plugin = filteredPlugins[selectedIndex]
          if (plugin) {
            if (plugin.isInstalled) {
              setParentViewState({
                type: 'manage-plugins',
                targetPlugin: plugin.entry.name,
                targetMarketplace: plugin.marketplaceName,
              })
            } else {
              setSelectedPlugin(plugin)
              setViewState('plugin-details')
              setDetailsMenuIndex(0)
              setInstallError(null)
            }
          }
        }
      },
    },
    {
      context: 'Select',
      isActive: listSearchable && !isSearchMode,
    },
  )

  useKeybindings(
    {
      'plugin:toggle': () => {
        if (selectedIndex < filteredPlugins.length) {
          const plugin = filteredPlugins[selectedIndex]
          if (plugin && !plugin.isInstalled) {
            const newSelection = new Set(selectedForInstall)
            if (newSelection.has(plugin.pluginId)) {
              newSelection.delete(plugin.pluginId)
            } else {
              newSelection.add(plugin.pluginId)
            }
            setSelectedForInstall(newSelection)
          }
        }
      },
      'plugin:install': () => {
        if (selectedForInstall.size > 0) {
          void installSelectedPlugins()
        }
      },
    },
    {
      context: 'Plugin',
      isActive: listSearchable && !isSearchMode,
    },
  )

  const detailsMenuOptions = React.useMemo(() => {
    if (!selectedPlugin) return []
    const hasHomepage = selectedPlugin.entry.homepage
    const githubRepo = extractGitHubRepo(selectedPlugin)
    return buildPluginDetailsMenuOptions(hasHomepage, githubRepo)
  }, [selectedPlugin])

  useKeybindings(
    {
      'select:previous': () => {
        if (detailsMenuIndex > 0) {
          setDetailsMenuIndex(detailsMenuIndex - 1)
        }
      },
      'select:next': () => {
        if (detailsMenuIndex < detailsMenuOptions.length - 1) {
          setDetailsMenuIndex(detailsMenuIndex + 1)
        }
      },
      'select:accept': () => {
        if (!selectedPlugin) return
        const action = detailsMenuOptions[detailsMenuIndex]?.action
        const scope = getPluginDetailsInstallScope(action)
        if (scope) {
          void handleSinglePluginInstall(selectedPlugin, scope)
        } else {
          const url = getPluginDetailsExternalUrl(selectedPlugin, action)
          if (url) {
            openPluginExternalUrl(url)
          } else if (action === 'back') {
            setViewState('plugin-list')
            setSelectedPlugin(null)
          }
        }
      },
    },
    {
      context: 'Select',
      isActive: viewState === 'plugin-details' && !!selectedPlugin,
    },
  )

  if (typeof viewState === 'object' && viewState.type === 'plugin-options') {
    const { plugin, pluginId } = viewState
    function finish(msg: string): void {
      setResult(msg)
      if (onInstallComplete) {
        void onInstallComplete()
      }
      setParentViewState({ type: 'menu' })
    }
    return (
      <PluginOptionsFlow
        plugin={plugin}
        pluginId={pluginId}
        onDone={(outcome, detail) => {
          finish(formatPluginOptionsDoneMessage(outcome, detail, plugin.name))
        }}
      />
    )
  }

  if (loading) {
    return <Text>Loading…</Text>
  }

  if (error) {
    return <Text color="error">{error}</Text>
  }

  if (viewState === 'plugin-details' && selectedPlugin) {
    const hasHomepage = selectedPlugin.entry.homepage
    const githubRepo = extractGitHubRepo(selectedPlugin)

    const menuOptions = buildPluginDetailsMenuOptions(hasHomepage, githubRepo)

    return (
      <Box flexDirection="column">
        <Box marginBottom={1}>
          <Text bold>Plugin details</Text>
        </Box>

        <Box flexDirection="column" marginBottom={1}>
          <Text bold>{selectedPlugin.entry.name}</Text>
          <Text dimColor>from {selectedPlugin.marketplaceName}</Text>
          {selectedPlugin.entry.version && (
            <Text dimColor>Version: {selectedPlugin.entry.version}</Text>
          )}
          {selectedPlugin.entry.description && (
            <Box marginTop={1}>
              <Text>{selectedPlugin.entry.description}</Text>
            </Box>
          )}
          {selectedPlugin.entry.author && (
            <Box marginTop={1}>
              <Text dimColor>
                By:{' '}
                {typeof selectedPlugin.entry.author === 'string'
                  ? selectedPlugin.entry.author
                  : selectedPlugin.entry.author.name}
              </Text>
            </Box>
          )}
        </Box>

        <PluginTrustWarning />

        {installError && (
          <Box marginBottom={1}>
            <Text color="error">Error: {installError}</Text>
          </Box>
        )}

        <Box flexDirection="column">
          {menuOptions.map((option, index) => (
            <Box key={option.action}>
              {detailsMenuIndex === index && <Text>{'> '}</Text>}
              {detailsMenuIndex !== index && <Text>{'  '}</Text>}
              <Text bold={detailsMenuIndex === index}>
                {isInstalling && getPluginDetailsInstallScope(option.action)
                  ? 'Installing…'
                  : option.label}
              </Text>
            </Box>
          ))}
        </Box>

        <Box marginTop={1}>
          <Text dimColor>
            <Byline>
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

  if (availablePlugins.length === 0) {
    return (
      <Box flexDirection="column">
        <Box marginBottom={1}>
          <Text bold>Discover plugins</Text>
        </Box>
        <EmptyStateMessage reason={emptyReason} />
        <Box marginTop={1}>
          <Text dimColor italic>
            Esc to go back
          </Text>
        </Box>
      </Box>
    )
  }

  const visiblePlugins = pagination.getVisibleItems(filteredPlugins)

  return (
    <Box
      flexDirection="column"
      // Dispatch target for search editing: useSearchInput's handleKeyDown
      // runs here (before useInput listeners) and self-gates on isActive.
      tabIndex={0}
      autoFocus
      onKeyDown={searchInputKeyDown}
    >
      <Box>
        <Text bold>Discover plugins</Text>
        {pagination.needsPagination && (
          <Text dimColor>
            {' '}
            ({pagination.scrollPosition.current}/
            {pagination.scrollPosition.total})
          </Text>
        )}
      </Box>

      <Box marginBottom={1}>
        <SearchBox
          query={searchQuery}
          isFocused={isSearchMode}
          isTerminalFocused={isTerminalFocused}
          width={terminalWidth - 4}
          cursorOffset={searchCursorOffset}
        />
      </Box>

      {warning && (
        <Box marginBottom={1}>
          <Text color="warning">
            {figures.warning} {warning}
          </Text>
        </Box>
      )}

      {filteredPlugins.length === 0 && searchQuery && (
        <Box marginBottom={1}>
          <Text dimColor>No plugins match &quot;{searchQuery}&quot;</Text>
        </Box>
      )}

      {pagination.scrollPosition.canScrollUp && (
        <Box>
          <Text dimColor> {figures.arrowUp} more above</Text>
        </Box>
      )}

      {/* Use startIndex in key to force re-render on scroll */}
      {visiblePlugins.map((plugin, visibleIndex) => {
        const actualIndex = pagination.toActualIndex(visibleIndex)
        const isSelected = selectedIndex === actualIndex
        const isSelectedForInstall = selectedForInstall.has(plugin.pluginId)
        const isInstallingThis = installingPlugins.has(plugin.pluginId)
        const isLast = visibleIndex === visiblePlugins.length - 1
        const installCountLabel = getPluginInstallCountLabel(
          plugin,
          installCounts,
        )

        return (
          <Box
            key={`${pagination.startIndex}-${plugin.pluginId}`}
            flexDirection="column"
            marginBottom={isLast && !error ? 0 : 1}
          >
            <Box>
              <Text
                color={isSelected && !isSearchMode ? 'suggestion' : undefined}
              >
                {isSelected && !isSearchMode ? figures.pointer : ' '}{' '}
              </Text>
              <Text>
                {isInstallingThis
                  ? figures.ellipsis
                  : isSelectedForInstall
                    ? figures.radioOn
                    : figures.radioOff}{' '}
                {plugin.entry.name}
                <Text dimColor> · {plugin.marketplaceName}</Text>
                {isCommunityManagedPlugin(plugin) && (
                  <Text dimColor> [Community Managed]</Text>
                )}
                {installCountLabel && (
                  <Text dimColor>
                    {' · '}
                    {installCountLabel}
                  </Text>
                )}
              </Text>
            </Box>
            {plugin.entry.description && (
              <Box marginLeft={4}>
                <Text dimColor>
                  {truncateToWidth(plugin.entry.description, 60)}
                </Text>
              </Box>
            )}
          </Box>
        )
      })}

      {pagination.scrollPosition.canScrollDown && (
        <Box>
          <Text dimColor> {figures.arrowDown} more below</Text>
        </Box>
      )}

      {error && (
        <Box marginTop={1}>
          <Text color="error">
            {figures.cross} {error}
          </Text>
        </Box>
      )}

      <DiscoverPluginsKeyHint
        hasSelection={selectedForInstall.size > 0}
        canToggle={
          selectedIndex < filteredPlugins.length &&
          !filteredPlugins[selectedIndex]?.isInstalled
        }
      />
    </Box>
  )
}

function DiscoverPluginsKeyHint({
  hasSelection,
  canToggle,
}: {
  hasSelection: boolean
  canToggle: boolean
}): React.ReactNode {
  return (
    <Box marginTop={1}>
      <Text dimColor italic>
        <Byline>
          {hasSelection && (
            <ConfigurableShortcutHint
              action="plugin:install"
              context="Plugin"
              description="install"
              bold
            />
          )}
          <Text>type to search</Text>
          {canToggle && (
            <ConfigurableShortcutHint
              action="plugin:toggle"
              context="Plugin"
              description="toggle"
            />
          )}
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
  )
}

function EmptyStateMessage({
  reason,
}: {
  reason: EmptyMarketplaceReason | null
}): React.ReactNode {
  return (
    <>
      {getEmptyMarketplaceMessageLines(reason).map((line, index) => (
        <Text dimColor key={index}>
          {line}
        </Text>
      ))}
    </>
  )
}
