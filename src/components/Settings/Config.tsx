/**
 * REPL host adapter for the settings dialog's Config tab: reads the store
 * slices Config renders from, holds the mount-time AppState snapshot the
 * Escape-revert restores, and wires the write callbacks with the same
 * updaters this file used before the panels/SettingsDialog/Config split. The
 * MCP sub-dialog wiring mirrors components/mcp/MCPSettings.tsx. Keeps the
 * original Config export so Settings.tsx keeps mounting it unchanged.
 */

import * as React from 'react'
import { useCallback, useState } from 'react'
import type {
  CommandResultDisplay,
  LocalJSXCommandContext,
} from '../../commands.js'
import {
  useMcpReconnect,
  useMcpToggleEnabled,
} from '../../services/mcp/MCPConnectionManager.js'
import {
  useAppState,
  useAppStateStore,
  useSetAppState,
} from '../../state/AppState.js'
import {
  Config as ConfigPanel,
  type AppStateSettingsPatch,
} from '../panels/SettingsDialog/Config.js'
import {
  appStateSettingsPatchUpdate,
  briefOnlyChangeUpdate,
  mainModelChangeUpdate,
  promptSuggestionChangeUpdate,
  reconcilePlanAutoModeUpdate,
  revertAppStateUpdate,
  serverDisconnectedUpdate,
  snapshotConfigMutableState,
  thinkingEnabledChangeUpdate,
  verboseChangeUpdate,
} from '../settingsConfigActions.js'

type Props = {
  onClose: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  context: LocalJSXCommandContext
  setTabsHidden: (hidden: boolean) => void
  onIsSearchModeChange?: (inSearchMode: boolean) => void
  contentHeight?: number
}

export function Config({
  onClose,
  context,
  setTabsHidden,
  onIsSearchModeChange,
  contentHeight,
}: Props): React.ReactNode {
  const mainLoopModel = useAppState(s => s.mainLoopModel)
  const verbose = useAppState(s => s.verbose)
  const thinkingEnabled = useAppState(s => s.thinkingEnabled)
  const fastMode = useAppState(s => s.fastMode ?? false)
  const promptSuggestionEnabled = useAppState(s => s.promptSuggestionEnabled)
  const mcp = useAppState(s => s.mcp)
  const agentDefinitions = useAppState(s => s.agentDefinitions)
  const syntaxHighlightingDisabled =
    useAppState(s => s.settings.syntaxHighlightingDisabled) ?? false
  const setAppState = useSetAppState()
  const reconnectMcpServer = useMcpReconnect()
  const toggleMcpServer = useMcpToggleEnabled()

  // AppState fields Config may modify — snapshot once at mount.
  const store = useAppStateStore()
  const [initialAppState] = useState(() =>
    snapshotConfigMutableState(store.getState()),
  )

  // A server whose auth was cleared: mark it needs-auth/failed and drop its
  // tools, commands and resources from the store.
  const onServerDisconnected = useCallback(
    (serverName: string, clientType: 'needs-auth' | 'failed'): void => {
      setAppState(serverDisconnectedUpdate(serverName, clientType))
    },
    [setAppState],
  )

  const onMainModelChange = useCallback(
    (value: string | null): void => {
      setAppState(mainModelChangeUpdate(value))
    },
    [setAppState],
  )

  const onVerboseChange = useCallback(
    (value: boolean): void => {
      setAppState(verboseChangeUpdate(value))
    },
    [setAppState],
  )

  const onAppStateSettingsPatch = useCallback(
    (patch: AppStateSettingsPatch): void => {
      setAppState(appStateSettingsPatchUpdate(patch))
    },
    [setAppState],
  )

  const onThinkingEnabledChange = useCallback(
    (enabled: boolean): void => {
      setAppState(thinkingEnabledChangeUpdate(enabled))
    },
    [setAppState],
  )

  const onPromptSuggestionChange = useCallback(
    (enabled: boolean): void => {
      setAppState(promptSuggestionChangeUpdate(enabled))
    },
    [setAppState],
  )

  const onBriefOnlyChange = useCallback(
    (isBriefOnly: boolean): void => {
      setAppState(briefOnlyChangeUpdate(isBriefOnly))
    },
    [setAppState],
  )

  const onReconcilePlanAutoMode = useCallback((): void => {
    setAppState(reconcilePlanAutoModeUpdate())
  }, [setAppState])

  const onRevertAppState = useCallback((): void => {
    setAppState(revertAppStateUpdate(initialAppState))
  }, [setAppState, initialAppState])

  return (
    <ConfigPanel
      onClose={onClose}
      context={context}
      setTabsHidden={setTabsHidden}
      onIsSearchModeChange={onIsSearchModeChange}
      contentHeight={contentHeight}
      mainLoopModel={mainLoopModel}
      verbose={verbose}
      thinkingEnabled={thinkingEnabled}
      fastMode={fastMode}
      promptSuggestionEnabled={promptSuggestionEnabled}
      mcpClients={mcp.clients}
      syntaxHighlightingDisabled={syntaxHighlightingDisabled}
      mcpTools={mcp.tools}
      mcpCommands={mcp.commands}
      mcpResources={mcp.resources}
      agentDefinitions={agentDefinitions.allAgents}
      onReconnect={reconnectMcpServer}
      onToggleEnabled={toggleMcpServer}
      onServerDisconnected={onServerDisconnected}
      onMainModelChange={onMainModelChange}
      onVerboseChange={onVerboseChange}
      onAppStateSettingsPatch={onAppStateSettingsPatch}
      onThinkingEnabledChange={onThinkingEnabledChange}
      onPromptSuggestionChange={onPromptSuggestionChange}
      onBriefOnlyChange={onBriefOnlyChange}
      onReconcilePlanAutoMode={onReconcilePlanAutoMode}
      onRevertAppState={onRevertAppState}
    />
  )
}
