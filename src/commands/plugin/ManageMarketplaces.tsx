import figures from 'figures'
import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { ConfigurableShortcutHint } from '../../components/ConfigurableShortcutHint.js'
import { Byline } from '../../components/design-system/Byline.js'
import { KeyboardShortcutHint } from '../../components/design-system/KeyboardShortcutHint.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- useInput needed for marketplace-specific u/r shortcuts and y/n confirmation not in keybinding schema
import { Box, Text, useInput } from '../../ink.js'
import {
  useKeybinding,
  useKeybindings,
} from '../../keybindings/useKeybinding.js'
import { plural } from '../../utils/stringUtils.js'
import {
  applyMarketplaceChanges,
  buildManageChangesSuccessMessage,
  buildManageMarketplaceDetailsOptions,
  formatMarketplaceUpdatedDate,
  getPendingMarketplaceCounts,
  hasPendingMarketplaceChanges,
  loadManageMarketplaceStates,
  type MarketplaceState,
  setMarketplaceAutoUpdateSetting,
  shouldShowMarketplaceAutoUpdateNotice,
  togglePendingMarketplaceUpdate,
} from './pluginMarketplaceModel.js'
import type { ViewState } from './types.js'

type Props = {
  setViewState: (state: ViewState) => void
  error?: string | null
  setError?: (error: string | null) => void
  setResult: (result: string | null) => void
  exitState: {
    pending: boolean
    keyName: 'Ctrl-C' | 'Ctrl-D' | null
  }
  onManageComplete?: () => void | Promise<void>
  targetMarketplace?: string
  action?: 'update' | 'remove'
}

type InternalViewState = 'list' | 'details' | 'confirm-remove'

export function ManageMarketplaces({
  setViewState,
  error,
  setError,
  setResult,
  exitState,
  onManageComplete,
  targetMarketplace,
  action,
}: Props): React.ReactNode {
  const [marketplaceStates, setMarketplaceStates] = useState<
    MarketplaceState[]
  >([])
  const [loading, setLoading] = useState(true)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [isProcessing, setIsProcessing] = useState(false)
  const [processError, setProcessError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [progressMessage, setProgressMessage] = useState<string | null>(null)
  const [internalView, setInternalView] = useState<InternalViewState>('list')
  const [selectedMarketplace, setSelectedMarketplace] =
    useState<MarketplaceState | null>(null)
  const [detailsMenuIndex, setDetailsMenuIndex] = useState(0)
  const hasAttemptedAutoAction = useRef(false)

  useEffect(() => {
    let cancelled = false
    const autoAction =
      targetMarketplace && !hasAttemptedAutoAction.current && !error
        ? (() => {
            hasAttemptedAutoAction.current = true
            return { targetMarketplace, action }
          })()
        : null

    void loadManageMarketplaceStates({ autoAction }).then(outcome => {
      if (cancelled) return
      setMarketplaceStates(outcome.states)
      if (outcome.processError) {
        setProcessError(outcome.processError)
      }
      if (outcome.loadError && setError) {
        setError(outcome.loadError)
      }
      if (outcome.autoDetails) {
        setSelectedIndex(outcome.autoDetails.targetIndex + 1)
        setSelectedMarketplace(outcome.autoDetails.marketplace)
        setInternalView('details')
      } else if (outcome.autoApply) {
        setSelectedIndex(outcome.autoApply.targetIndex + 1)
        setMarketplaceStates(outcome.autoApply.states)
        setTimeout(applyChanges, 100, outcome.autoApply.states)
      } else if (outcome.notFoundMessage && setError) {
        setError(outcome.notFoundMessage)
      }
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional
  }, [targetMarketplace, action, error])

  const hasPendingChanges = () =>
    hasPendingMarketplaceChanges(marketplaceStates)

  const applyChanges = async (states?: MarketplaceState[]) => {
    const statesToProcess = states || marketplaceStates
    const wasInDetailsView = internalView === 'details'
    setIsProcessing(true)
    setProcessError(null)
    setSuccessMessage(null)
    setProgressMessage(null)

    const outcome = await applyMarketplaceChanges({
      statesToProcess,
      onProgress: message => setProgressMessage(message),
      onManageComplete,
    })

    if (outcome.ok) {
      setMarketplaceStates(outcome.states)

      if (wasInDetailsView && selectedMarketplace) {
        const updatedMarketplace = outcome.states.find(
          s => s.name === selectedMarketplace.name,
        )
        if (updatedMarketplace) {
          setSelectedMarketplace(updatedMarketplace)
        }
      }

      const successMsg = buildManageChangesSuccessMessage({
        updatedCount: outcome.updatedCount,
        removedCount: outcome.removedCount,
        updatedPluginCount: outcome.updatedPluginCount,
      })

      if (successMsg) {
        if (wasInDetailsView) {
          setSuccessMessage(successMsg)
        } else {
          setResult(successMsg)
          setTimeout(setViewState, 2000, { type: 'menu' as const })
        }
      } else if (!wasInDetailsView) {
        setViewState({ type: 'menu' })
      }
    } else {
      const errorMsg = outcome.error
      setProcessError(errorMsg)
      if (setError) {
        setError(errorMsg)
      }
    }

    setIsProcessing(false)
    setProgressMessage(null)
  }

  const confirmRemove = async () => {
    if (!selectedMarketplace) return

    const newStates = marketplaceStates.map(state =>
      state.name === selectedMarketplace.name
        ? { ...state, pendingRemove: true }
        : state,
    )
    setMarketplaceStates(newStates)
    await applyChanges(newStates)
  }

  const handleToggleAutoUpdate = async (marketplace: MarketplaceState) => {
    const newAutoUpdate = !marketplace.autoUpdate
    const result = await setMarketplaceAutoUpdateSetting(
      marketplace.name,
      newAutoUpdate,
    )
    if (result.ok) {
      setMarketplaceStates(prev =>
        prev.map(state =>
          state.name === marketplace.name
            ? { ...state, autoUpdate: newAutoUpdate }
            : state,
        ),
      )

      setSelectedMarketplace(prev =>
        prev ? { ...prev, autoUpdate: newAutoUpdate } : prev,
      )
    } else {
      setProcessError(result.error)
    }
  }

  useKeybinding(
    'confirm:no',
    () => {
      setInternalView('list')
      setDetailsMenuIndex(0)
    },
    {
      context: 'Confirmation',
      isActive:
        !isProcessing &&
        (internalView === 'details' || internalView === 'confirm-remove'),
    },
  )

  useKeybinding(
    'confirm:no',
    () => {
      setMarketplaceStates(prev =>
        prev.map(state => ({
          ...state,
          pendingUpdate: false,
          pendingRemove: false,
        })),
      )
      setSelectedIndex(0)
    },
    {
      context: 'Confirmation',
      isActive: !isProcessing && internalView === 'list' && hasPendingChanges(),
    },
  )

  useKeybinding(
    'confirm:no',
    () => {
      setViewState({ type: 'menu' })
    },
    {
      context: 'Confirmation',
      isActive:
        !isProcessing && internalView === 'list' && !hasPendingChanges(),
    },
  )

  useKeybindings(
    {
      'select:previous': () => setSelectedIndex(prev => Math.max(0, prev - 1)),
      'select:next': () => {
        const totalItems = marketplaceStates.length + 1
        setSelectedIndex(prev => Math.min(totalItems - 1, prev + 1))
      },
      'select:accept': () => {
        const marketplaceIndex = selectedIndex - 1
        if (selectedIndex === 0) {
          setViewState({ type: 'add-marketplace' })
        } else if (hasPendingChanges()) {
          void applyChanges()
        } else {
          const marketplace = marketplaceStates[marketplaceIndex]
          if (marketplace) {
            setSelectedMarketplace(marketplace)
            setInternalView('details')
            setDetailsMenuIndex(0)
          }
        }
      },
    },
    { context: 'Select', isActive: !isProcessing && internalView === 'list' },
  )

  useInput(
    input => {
      const marketplaceIndex = selectedIndex - 1
      if ((input === 'u' || input === 'U') && marketplaceIndex >= 0) {
        setMarketplaceStates(prev =>
          togglePendingMarketplaceUpdate(prev, marketplaceIndex),
        )
      } else if ((input === 'r' || input === 'R') && marketplaceIndex >= 0) {
        const marketplace = marketplaceStates[marketplaceIndex]
        if (marketplace) {
          setSelectedMarketplace(marketplace)
          setInternalView('confirm-remove')
        }
      }
    },
    { isActive: !isProcessing && internalView === 'list' },
  )

  useKeybindings(
    {
      'select:previous': () =>
        setDetailsMenuIndex(prev => Math.max(0, prev - 1)),
      'select:next': () => {
        const menuOptions =
          buildManageMarketplaceDetailsOptions(selectedMarketplace)
        setDetailsMenuIndex(prev => Math.min(menuOptions.length - 1, prev + 1))
      },
      'select:accept': () => {
        if (!selectedMarketplace) return
        const menuOptions =
          buildManageMarketplaceDetailsOptions(selectedMarketplace)
        const selectedOption = menuOptions[detailsMenuIndex]
        if (selectedOption?.value === 'browse') {
          setViewState({
            type: 'browse-marketplace',
            targetMarketplace: selectedMarketplace.name,
          })
        } else if (selectedOption?.value === 'update') {
          const newStates = marketplaceStates.map(state =>
            state.name === selectedMarketplace.name
              ? { ...state, pendingUpdate: true }
              : state,
          )
          setMarketplaceStates(newStates)
          void applyChanges(newStates)
        } else if (selectedOption?.value === 'toggle-auto-update') {
          void handleToggleAutoUpdate(selectedMarketplace)
        } else if (selectedOption?.value === 'remove') {
          setInternalView('confirm-remove')
        }
      },
    },
    {
      context: 'Select',
      isActive: !isProcessing && internalView === 'details',
    },
  )

  useInput(
    input => {
      if (input === 'y' || input === 'Y') {
        void confirmRemove()
      } else if (input === 'n' || input === 'N') {
        setInternalView('list')
        setSelectedMarketplace(null)
      }
    },
    { isActive: !isProcessing && internalView === 'confirm-remove' },
  )

  if (loading) {
    return <Text>Loading marketplaces…</Text>
  }

  if (marketplaceStates.length === 0) {
    return (
      <Box flexDirection="column">
        <Box marginBottom={1}>
          <Text bold>Manage marketplaces</Text>
        </Box>

        <Box flexDirection="row" gap={1}>
          <Text color="suggestion">{figures.pointer} +</Text>
          <Text bold color="suggestion">
            Add Marketplace
          </Text>
        </Box>

        <Box marginLeft={3}>
          <Text dimColor italic>
            {exitState.pending ? (
              <>Press {exitState.keyName} again to go back</>
            ) : (
              <Byline>
                <ConfigurableShortcutHint
                  action="select:accept"
                  context="Select"
                  description="select"
                />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  description="go back"
                />
              </Byline>
            )}
          </Text>
        </Box>
      </Box>
    )
  }

  if (internalView === 'confirm-remove' && selectedMarketplace) {
    const pluginCount = selectedMarketplace.installedPlugins?.length || 0
    return (
      <Box flexDirection="column">
        <Text bold color="warning">
          Remove marketplace <Text italic>{selectedMarketplace.name}</Text>?
        </Text>
        <Box flexDirection="column">
          {pluginCount > 0 && (
            <Box marginTop={1}>
              <Text color="warning">
                This will also uninstall {pluginCount}{' '}
                {plural(pluginCount, 'plugin')} from this marketplace:
              </Text>
            </Box>
          )}
          {selectedMarketplace.installedPlugins &&
            selectedMarketplace.installedPlugins.length > 0 && (
              <Box flexDirection="column" marginTop={1} marginLeft={2}>
                {selectedMarketplace.installedPlugins.map(plugin => (
                  <Text key={plugin.name} dimColor>
                    • {plugin.name}
                  </Text>
                ))}
              </Box>
            )}
          <Box marginTop={1}>
            <Text>
              Press <Text bold>y</Text> to confirm or <Text bold>n</Text> to
              cancel
            </Text>
          </Box>
        </Box>
      </Box>
    )
  }

  if (internalView === 'details' && selectedMarketplace) {
    // Check pendingUpdate first so we show updating state immediately when user presses Enter
    const isUpdating = selectedMarketplace.pendingUpdate || isProcessing

    const menuOptions =
      buildManageMarketplaceDetailsOptions(selectedMarketplace)

    return (
      <Box flexDirection="column">
        <Text bold>{selectedMarketplace.name}</Text>
        <Text dimColor>{selectedMarketplace.source}</Text>
        <Box marginTop={1}>
          <Text>
            {selectedMarketplace.pluginCount || 0} available{' '}
            {plural(selectedMarketplace.pluginCount || 0, 'plugin')}
          </Text>
        </Box>

        {selectedMarketplace.installedPlugins &&
          selectedMarketplace.installedPlugins.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Text bold>
                Installed plugins ({selectedMarketplace.installedPlugins.length}
                ):
              </Text>
              <Box flexDirection="column" marginLeft={1}>
                {selectedMarketplace.installedPlugins.map(plugin => (
                  <Box key={plugin.name} flexDirection="row" gap={1}>
                    <Text>{figures.bullet}</Text>
                    <Box flexDirection="column">
                      <Text>{plugin.name}</Text>
                      <Text dimColor>{plugin.manifest.description}</Text>
                    </Box>
                  </Box>
                ))}
              </Box>
            </Box>
          )}

        {isUpdating && (
          <Box marginTop={1} flexDirection="column">
            <Text color="claude">Updating marketplace…</Text>
            {progressMessage && <Text dimColor>{progressMessage}</Text>}
          </Box>
        )}

        {!isUpdating && successMessage && (
          <Box marginTop={1}>
            <Text color="claude">{successMessage}</Text>
          </Box>
        )}

        {!isUpdating && processError && (
          <Box marginTop={1}>
            <Text color="error">{processError}</Text>
          </Box>
        )}

        {!isUpdating && (
          <Box flexDirection="column" marginTop={1}>
            {menuOptions.map((option, idx) => {
              if (!option) return null
              const isSelected = idx === detailsMenuIndex
              return (
                <Box key={option.value}>
                  <Text color={isSelected ? 'suggestion' : undefined}>
                    {isSelected ? figures.pointer : ' '} {option.label}
                  </Text>
                  {option.secondaryLabel && (
                    <Text dimColor> {option.secondaryLabel}</Text>
                  )}
                </Box>
              )
            })}
          </Box>
        )}

        {!isUpdating &&
          shouldShowMarketplaceAutoUpdateNotice(selectedMarketplace) && (
            <Box marginTop={1}>
              <Text dimColor>
                Auto-update enabled. Claude Code will automatically update this
                marketplace and its installed plugins.
              </Text>
            </Box>
          )}

        <Box marginLeft={3}>
          <Text dimColor italic>
            {isUpdating ? (
              <>Please wait…</>
            ) : (
              <Byline>
                <ConfigurableShortcutHint
                  action="select:accept"
                  context="Select"
                  description="select"
                />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  description="go back"
                />
              </Byline>
            )}
          </Text>
        </Box>
      </Box>
    )
  }

  const { updateCount, removeCount } =
    getPendingMarketplaceCounts(marketplaceStates)

  return (
    <Box flexDirection="column">
      <Box marginBottom={1}>
        <Text bold>Manage marketplaces</Text>
      </Box>

      <Box flexDirection="row" gap={1} marginBottom={1}>
        <Text color={selectedIndex === 0 ? 'suggestion' : undefined}>
          {selectedIndex === 0 ? figures.pointer : ' '} +
        </Text>
        <Text bold color={selectedIndex === 0 ? 'suggestion' : undefined}>
          Add Marketplace
        </Text>
      </Box>

      <Box flexDirection="column">
        {marketplaceStates.map((state, idx) => {
          const isSelected = idx + 1 === selectedIndex // +1 because Add Marketplace is at index 0

          const indicators: string[] = []
          if (state.pendingUpdate) indicators.push('UPDATE')
          if (state.pendingRemove) indicators.push('REMOVE')

          return (
            <Box key={state.name} flexDirection="row" gap={1} marginBottom={1}>
              <Text color={isSelected ? 'suggestion' : undefined}>
                {isSelected ? figures.pointer : ' '}{' '}
                {state.pendingRemove ? figures.cross : figures.bullet}
              </Text>
              <Box flexDirection="column" flexGrow={1}>
                <Box flexDirection="row" gap={1}>
                  <Text
                    bold
                    strikethrough={state.pendingRemove}
                    dimColor={state.pendingRemove}
                  >
                    {state.name === 'claude-plugins-official' && (
                      <Text color="claude">✻ </Text>
                    )}
                    {state.name}
                    {state.name === 'claude-plugins-official' && (
                      <Text color="claude"> ✻</Text>
                    )}
                  </Text>
                  {indicators.length > 0 && (
                    <Text color="warning">[{indicators.join(', ')}]</Text>
                  )}
                </Box>
                <Text dimColor>{state.source}</Text>
                <Text dimColor>
                  {state.pluginCount !== undefined && (
                    <>{state.pluginCount} available</>
                  )}
                  {state.installedPlugins &&
                    state.installedPlugins.length > 0 && (
                      <> • {state.installedPlugins.length} installed</>
                    )}
                  {state.lastUpdated && (
                    <>
                      {' '}
                      • Updated{' '}
                      {formatMarketplaceUpdatedDate(state.lastUpdated)}
                    </>
                  )}
                </Text>
              </Box>
            </Box>
          )
        })}
      </Box>

      {hasPendingChanges() && (
        <Box marginTop={1} flexDirection="column">
          <Text>
            <Text bold>Pending changes:</Text>{' '}
            <Text dimColor>Enter to apply</Text>
          </Text>
          {updateCount > 0 && (
            <Text>
              • Update {updateCount} {plural(updateCount, 'marketplace')}
            </Text>
          )}
          {removeCount > 0 && (
            <Text color="warning">
              • Remove {removeCount} {plural(removeCount, 'marketplace')}
            </Text>
          )}
        </Box>
      )}

      {isProcessing && (
        <Box marginTop={1}>
          <Text color="claude">Processing changes…</Text>
        </Box>
      )}

      {processError && (
        <Box marginTop={1}>
          <Text color="error">{processError}</Text>
        </Box>
      )}

      <ManageMarketplacesKeyHints
        exitState={exitState}
        hasPendingActions={hasPendingChanges()}
      />
    </Box>
  )
}

type ManageMarketplacesKeyHintsProps = {
  exitState: Props['exitState']
  hasPendingActions: boolean
}

function ManageMarketplacesKeyHints({
  exitState,
  hasPendingActions,
}: ManageMarketplacesKeyHintsProps): React.ReactNode {
  if (exitState.pending) {
    return (
      <Box marginTop={1}>
        <Text dimColor italic>
          Press {exitState.keyName} again to go back
        </Text>
      </Box>
    )
  }

  return (
    <Box marginTop={1}>
      <Text dimColor italic>
        <Byline>
          {hasPendingActions && (
            <ConfigurableShortcutHint
              action="select:accept"
              context="Select"
              description="apply changes"
            />
          )}
          {!hasPendingActions && (
            <ConfigurableShortcutHint
              action="select:accept"
              context="Select"
              description="select"
            />
          )}
          {!hasPendingActions && (
            <KeyboardShortcutHint shortcut="u" action="update" />
          )}
          {!hasPendingActions && (
            <KeyboardShortcutHint shortcut="r" action="remove" />
          )}
          <ConfigurableShortcutHint
            action="confirm:no"
            context="Confirmation"
            description={hasPendingActions ? 'cancel' : 'go back'}
          />
        </Byline>
      </Text>
    </Box>
  )
}
