// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
// Host-agnostic Config tab of the settings dialog: renders from neutral props
// and reaches AppState writes through typed callbacks. The host adapter
// (components/Settings/Config.tsx) reads the store and wires the callbacks.
import {
  Box,
  Text,
  useTheme,
  useThemeSetting,
  useTerminalFocus,
} from '../../../ink.js'
import type { KeyboardEvent } from '../../../ink/events/keyboard-event.js'
import * as React from 'react'
import { useState, useCallback, useMemo } from 'react'
import {
  useKeybinding,
  useKeybindings,
} from '../../../keybindings/useKeybinding.js'
import figures from 'figures'
import { ThemePicker as ThemePickerPanel } from '../ThemePickerDialog/ThemePicker.js'
import { ModelPicker as ModelPickerPanel } from '../ModelPickerDialog/ModelPicker.js'
import type { ModelSetting } from '../../../utils/model/model.js'
import { ClaudeMdExternalIncludesDialog } from '../../ClaudeMdExternalIncludesDialog.js'
import {
  ChannelDowngradeDialog,
  type ChannelDowngradeChoice,
} from '../../ChannelDowngradeDialog.js'
import { Dialog } from '../../design-system/Dialog.js'
import { Select } from '../../CustomSelect/index.js'
import { MCPSettings as MCPSettingsPanel } from '../MCPDialog/MCPSettings.js'
import { buildSettingsRows } from './settingsRows.js'
import type { McpActions } from '../../../services/mcp/mcpActions.js'
import type {
  MCPServerConnection,
  ServerResource,
} from '../../../services/mcp/types.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import type { Tool } from '../../../Tool.js'
import TextInput from '../../TextInput.js'
import { getMemoryFiles } from 'src/utils/claudemd.js'
import {
  formatAutoUpdaterDisabledReason,
  getAutoUpdaterDisabledReason,
  getGlobalConfig,
} from '../../../utils/config.js'
import {
  getInitialSettings,
  getSettingsForSource,
} from '../../../utils/settings/settings.js'
import { getUserMsgOptIn } from '../../../bootstrap/state.js'
import { KeyboardShortcutHint } from '../../design-system/KeyboardShortcutHint.js'
import { ConfigurableShortcutHint } from '../../ConfigurableShortcutHint.js'
import { Byline } from '../../design-system/Byline.js'
import { useTabHeaderFocus } from '../../design-system/Tabs.js'
import { useIsInsideModal } from '../../../context/modalContext.js'
import { SearchBox } from '../../SearchBox.js'
import type {
  Command,
  LocalJSXCommandContext,
  CommandResultDisplay,
} from '../../../commands.js'
import { useSearchInput } from '../../../hooks/useSearchInput.js'
import { useTerminalSize } from '../../../hooks/useTerminalSize.js'
import {
  buildConfigChangeSummary,
  buildConfigSettingsItems,
  clampToSelectableSettingRow,
  getAutoCompactDialogTitle,
  getAutoCompactHelpText,
  getAutoCompactSettingSubmenu,
  getAutoCompactUnit,
  getAutoCompactValues,
  getConfigCloseResult,
  getManagedSettingSubmenu,
  getMCP_ServersSummary,
  getNextEnumValue,
  getNextSettingSelectionIndex,
  getScrollOffsetForSelection,
  getSettingValueDisplay,
  getThinkingWarningVisibilityAfterToggle,
  isManagedEnumSubmenuSetting,
  validateAutoCompactNumberInput,
  type AppStateSettingsPatch,
  type AutoCompactSubmenu,
  type ConfigSettingChangeValue,
  type SubMenu,
} from './configSettingsModel.js'
import {
  applyConfigSettingChange,
  getConfigEnvironmentFlags,
  getExternalIncludesView,
  getModelPickerShowFastModeNotice,
  hasApprovedExternalIncludes,
  persistAutoCompactNumber,
  persistAutoUpdatesChannelChange,
  persistChannelDowngradeChoice,
  persistSyntaxHighlightingDisabled,
  restoreUserMsgOptInIfChanged,
  revertConfigSettingsPersistence,
} from './configSettingsActions.js'

export type { AppStateSettingsPatch } from './configSettingsModel.js'

export type Props = {
  onClose: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  context: LocalJSXCommandContext
  setTabsHidden: (hidden: boolean) => void
  onIsSearchModeChange?: (inSearchMode: boolean) => void
  contentHeight?: number
  // ---- Store reads ----
  mainLoopModel: ModelSetting
  verbose: boolean
  thinkingEnabled: boolean | undefined
  /** AppState.fastMode — the session's fast-mode flag. */
  fastMode: boolean
  promptSuggestionEnabled: boolean
  mcpClients: MCPServerConnection[]
  /** AppState.settings.syntaxHighlightingDisabled ?? false (ThemePicker submenu). */
  syntaxHighlightingDisabled: boolean
  // ---- MCP sub-dialog props (panels/MCPDialog/MCPSettings) ----
  mcpTools: Tool[]
  mcpCommands: Command[]
  mcpResources: Record<string, ServerResource[]>
  agentDefinitions: AgentDefinition[]
  onReconnect: McpActions['reconnectMcpServer']
  onToggleEnabled: McpActions['toggleMcpServer']
  onServerDisconnected: (
    serverName: string,
    clientType: 'needs-auth' | 'failed',
  ) => void
  // ---- AppState writes ----
  onMainModelChange: (value: string | null) => void
  onVerboseChange: (value: boolean) => void
  onAppStateSettingsPatch: (patch: AppStateSettingsPatch) => void
  onThinkingEnabledChange: (enabled: boolean) => void
  onPromptSuggestionChange: (enabled: boolean) => void
  /** No-op when isBriefOnly already equals the argument. */
  onBriefOnlyChange: (isBriefOnly: boolean) => void
  /** Reconciles toolPermissionContext via transitionPlanAutoMode. */
  onReconcilePlanAutoMode: () => void
  /**
   * Batch-restores all possibly-touched AppState fields to the adapter's
   * mount-time snapshot, including the transitionPlanAutoMode reconcile.
   */
  onRevertAppState: () => void
}

export function Config({
  onClose,
  context,
  setTabsHidden,
  onIsSearchModeChange,
  contentHeight,
  mainLoopModel,
  verbose,
  thinkingEnabled,
  fastMode,
  promptSuggestionEnabled,
  mcpClients,
  syntaxHighlightingDisabled,
  mcpTools,
  mcpCommands,
  mcpResources,
  agentDefinitions,
  onReconnect,
  onToggleEnabled,
  onServerDisconnected,
  onMainModelChange,
  onVerboseChange,
  onAppStateSettingsPatch,
  onThinkingEnabledChange,
  onPromptSuggestionChange,
  onBriefOnlyChange,
  onReconcilePlanAutoMode,
  onRevertAppState,
}: Props): React.ReactNode {
  const { headerFocused, focusHeader } = useTabHeaderFocus()
  const insideModal = useIsInsideModal()
  const [, setTheme] = useTheme()
  const themeSetting = useThemeSetting()
  const [settingsData, setSettingsData] = useState(getInitialSettings)
  const initialSettingsData = React.useRef(settingsData)
  const initialConfig = React.useRef(getGlobalConfig())
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [scrollOffset, setScrollOffset] = useState(0)
  const [isSearchMode, setIsSearchMode] = useState(true)
  const isTerminalFocused = useTerminalFocus()
  const { rows } = useTerminalSize()
  // contentHeight is set by Settings.tsx (same value passed to Tabs to fix
  // pane height across all tabs — prevents layout jank when switching).
  // Reserve ~10 rows for chrome (search box, gaps, footer, scroll hints).
  // Fallback calc for standalone rendering (tests).
  const paneCap = contentHeight ?? Math.min(Math.floor(rows * 0.8), 30)
  const maxVisible = Math.max(5, paneCap - 10)
  const mcpServersSummary = useMemo(
    () => getMCP_ServersSummary(mcpClients),
    [mcpClients],
  )
  // Pending-change summary shown when the dialog closes. Values are the
  // fully formatted message lines ("Set <label> to <value>"), formatted at
  // the call site that knows the human label — keys only dedupe entries.
  const [changes, setChanges] = useState<{ [key: string]: string }>({})
  const initialThinkingEnabled = React.useRef(thinkingEnabled)
  // Per-source settings snapshots for revert-on-escape. getInitialSettings()
  // returns merged-across-sources which can't tell us what to delete vs
  // restore; per-source snapshots + updateSettingsForSource's
  // undefined-deletes-key semantics can. Lazy-init via useState (no setter) to
  // avoid reading settings files on every render — useRef evaluates its arg
  // eagerly even though only the first result is kept.
  const [initialLocalSettings] = useState(() =>
    getSettingsForSource('localSettings'),
  )
  const [initialUserSettings] = useState(() =>
    getSettingsForSource('userSettings'),
  )
  const initialThemeSetting = React.useRef(themeSetting)
  // Bootstrap state snapshot — userMsgOptIn is outside AppState, so
  // revertChanges needs to restore it separately. Without this, cycling
  // defaultView to 'chat' then Escape leaves the tool active while the
  // display filter reverts — the exact ambient-activation behavior the
  // entitlement/opt-in split is meant to prevent.
  const [initialUserMsgOptIn] = useState(getUserMsgOptIn)
  // Set on first user-visible change; gates revertChanges() on Escape so
  // opening-then-closing doesn't trigger redundant disk writes.
  const isDirty = React.useRef(false)
  const [showThinkingWarning, setShowThinkingWarning] = useState(false)
  const [showSubmenu, setShowSubmenu] = useState<SubMenu | null>(null)
  const [numericInput, setNumericInput] = useState('')
  const [numericInputCursorOffset, setNumericInputCursorOffset] = useState(0)
  const [numericInputError, setNumericInputError] = useState<string | null>(
    null,
  )
  const [numericInputWarning, setNumericInputWarning] = useState<string | null>(
    null,
  )
  const {
    query: searchQuery,
    setQuery: setSearchQuery,
    cursorOffset: searchCursorOffset,
    handleKeyDown: searchInputKeyDown,
  } = useSearchInput({
    isActive: isSearchMode && showSubmenu === null && !headerFocused,
    onExit: () => setIsSearchMode(false),
    onExitUp: focusHeader,
    // Ctrl+C/D must reach Settings' useExitOnCtrlCD; 'd' also avoids
    // double-action (delete-char + exit-pending).
    passthroughCtrlKeys: ['c', 'd'],
  })

  // Tell the parent when Config's own Esc handler is active so Settings cedes
  // confirm:no. Only true when search mode owns the keyboard — not when the
  // tab header is focused (then Settings must handle Esc-to-close).
  const ownsEsc = isSearchMode && !headerFocused
  React.useEffect(() => {
    onIsSearchModeChange?.(ownsEsc)
  }, [ownsEsc, onIsSearchModeChange])

  const {
    isConnectedToIde,
    isSupportedTerminal: supportedTerminal,
    showAutoInDefaultModePicker,
    showDefaultViewPicker,
  } = getConfigEnvironmentFlags(context.options.mcpClients)

  const memoryFiles = React.use(getMemoryFiles(true))
  const externalIncludesView = useMemo(
    () => getExternalIncludesView(memoryFiles),
    [memoryFiles],
  )
  const shouldShowExternalIncludesToggle =
    externalIncludesView.shouldShowExternalIncludesToggle

  const autoUpdaterDisabledReason = getAutoUpdaterDisabledReason()
  const { autoCompactPercentage, autoCompactBuffer } =
    getAutoCompactValues(settingsData)

  function openAutoCompactNumberEditor(
    submenu: AutoCompactSubmenu,
    value: number,
  ): void {
    setNumericInput(value.toString())
    setNumericInputCursorOffset(0)
    setNumericInputError(null)
    setNumericInputWarning(null)
    setShowSubmenu(submenu)
    setTabsHidden(true)
  }

  function getActiveAutoCompactSubmenu(): AutoCompactSubmenu | null {
    return showSubmenu === 'AutoCompactPercentage' ||
      showSubmenu === 'AutoCompactBuffer'
      ? showSubmenu
      : null
  }

  function handleAutoCompactNumberChange(value: string): void {
    setNumericInput(value)
    const result = validateAutoCompactNumberInput(
      value,
      getActiveAutoCompactSubmenu(),
    )
    setNumericInputError(result.error ?? null)
    setNumericInputWarning(result.warning ?? null)
  }

  function handleAutoCompactNumberSubmit(value: string): void {
    const activeSubmenu = getActiveAutoCompactSubmenu()
    const result = validateAutoCompactNumberInput(value, activeSubmenu)
    setNumericInputError(result.error ?? null)
    setNumericInputWarning(result.warning ?? null)
    if (result.error || result.parsed === undefined) {
      return
    }

    isDirty.current = true
    if (activeSubmenu) {
      persistAutoCompactNumber(activeSubmenu, result.parsed, setSettingsData)
    }

    setShowSubmenu(null)
    setTabsHidden(false)
  }

  const setChangeMessage = useCallback(
    (key: string, message: string | null): void => {
      setChanges(prev => {
        if (message === null) {
          if (!(key in prev)) return prev
          const next = { ...prev }
          delete next[key]
          return next
        }
        return { ...prev, [key]: message }
      })
    },
    [],
  )

  const handleSettingChange = useCallback(
    (id: string, value: ConfigSettingChangeValue): void => {
      applyConfigSettingChange({
        id,
        value,
        settingsData,
        changes,
        setSettingsData,
        setChangeMessage,
        callbacks: {
          onAppStateSettingsPatch,
          onMainModelChange,
          onVerboseChange,
          onThinkingEnabledChange,
          onPromptSuggestionChange,
          onBriefOnlyChange,
          onReconcilePlanAutoMode,
          onThemeChange: setTheme,
        },
      })
    },
    [
      settingsData,
      changes,
      setChangeMessage,
      onAppStateSettingsPatch,
      onMainModelChange,
      onVerboseChange,
      onThinkingEnabledChange,
      onPromptSuggestionChange,
      onBriefOnlyChange,
      onReconcilePlanAutoMode,
      setTheme,
    ],
  )

  const settingsItems = buildConfigSettingsItems({
    settingsData,
    themeSetting,
    mainLoopModel,
    verbose,
    thinkingEnabled,
    promptSuggestionEnabled,
    mcpServersSummary,
    autoUpdaterDisabledReason,
    showAutoInDefaultModePicker,
    showDefaultViewPicker,
    isConnectedToIde,
    isSupportedTerminal: supportedTerminal,
    shouldShowExternalIncludesToggle,
    hasApprovedExternalIncludes: shouldShowExternalIncludesToggle
      ? hasApprovedExternalIncludes()
      : false,
    onSettingChange: handleSettingChange,
  })

  // Section rows: category header + that category's (matching) settings
  const settingsRows = React.useMemo(
    () => buildSettingsRows(settingsItems, searchQuery),
    [settingsItems, searchQuery],
  )
  const firstSettingIndex = React.useMemo(
    () => settingsRows.findIndex(row => row.kind === 'setting'),
    [settingsRows],
  )

  // Adjust selected index when the row list shrinks, keep the selected
  // row visible when maxVisible changes (e.g., terminal resize), and snap
  // the selection off a header row if a filter/resize landed it there.
  React.useEffect(() => {
    if (settingsRows.length === 0) return
    if (selectedIndex >= settingsRows.length) {
      const newIndex = clampToSelectableSettingRow(
        settingsRows,
        settingsRows.length - 1,
        firstSettingIndex,
      )
      setSelectedIndex(newIndex)
      setScrollOffset(Math.max(0, newIndex - maxVisible + 1))
      return
    }
    const newIndex = clampToSelectableSettingRow(
      settingsRows,
      selectedIndex,
      firstSettingIndex,
    )
    if (newIndex !== selectedIndex) setSelectedIndex(newIndex)
    setScrollOffset(prev =>
      getScrollOffsetForSelection(prev, newIndex, maxVisible),
    )
  }, [settingsRows, selectedIndex, maxVisible, firstSettingIndex])

  // Keep the selected item visible within the scroll window.
  // Called synchronously from navigation handlers to avoid a render frame
  // where the selected item falls outside the visible window.
  const adjustScrollOffset = useCallback(
    (newIndex: number) => {
      setScrollOffset(prev =>
        getScrollOffsetForSelection(prev, newIndex, maxVisible),
      )
    },
    [maxVisible],
  )

  // Enter: keep all changes (already persisted by onChange handlers), close
  // with a summary of what changed.
  const handleSaveAndClose = useCallback(() => {
    // Submenu handling: each submenu has its own Enter/Esc — don't close
    // the whole panel while one is open.
    if (showSubmenu !== null) {
      return
    }
    const formattedChanges = buildConfigChangeSummary({
      changes,
      themeSetting,
      initialThemeSetting: initialThemeSetting.current,
      initialSettings: initialSettingsData.current,
      currentSettings: settingsData,
    })
    const { result, options } = getConfigCloseResult(formattedChanges)
    onClose(result, options)
  }, [showSubmenu, changes, settingsData, themeSetting, onClose])

  // Restore all state stores to their mount-time snapshots. Changes are
  // applied to disk/AppState immediately on toggle, so "cancel" means
  // actively writing the old values back.
  const revertChanges = useCallback(() => {
    // Theme: restores ThemeProvider React state and persists the setting via
    // freecode.json before the remaining snapshots are restored.
    if (themeSetting !== initialThemeSetting.current) {
      setTheme(initialThemeSetting.current)
    }
    revertConfigSettingsPersistence({
      initialGlobalConfig: initialConfig.current,
      initialLocalSettings,
      initialUserSettings,
    })
    // AppState: batch-restore all possibly-touched fields. The adapter holds
    // the mount-time snapshot of the fields Config may modify and runs the
    // identical batch updater, including the auto-mode reconcile.
    onRevertAppState()
    // Bootstrap state: restore userMsgOptIn. Only touched by the defaultView
    // onChange above, so no additional gate needed here (that path only
    // exists when showDefaultViewPicker is true).
    restoreUserMsgOptInIfChanged(initialUserMsgOptIn)
  }, [
    themeSetting,
    setTheme,
    initialLocalSettings,
    initialUserSettings,
    initialUserMsgOptIn,
    onRevertAppState,
  ])

  const handleEscape = useCallback(() => {
    if (showSubmenu !== null) {
      return
    }
    if (isDirty.current) {
      revertChanges()
    }
    onClose('Config dialog dismissed', { display: 'system' })
  }, [showSubmenu, revertChanges, onClose])

  // Disable when submenu is open so the submenu's Dialog handles ESC, and in
  // search mode so the onKeyDown handler (which clears-then-exits search)
  // wins — otherwise Escape in search would jump straight to revert+close.
  useKeybinding('confirm:no', handleEscape, {
    context: 'Settings',
    isActive: showSubmenu === null && !isSearchMode && !headerFocused,
  })
  // Save-and-close fires on Enter only when not in search mode (Enter there
  // exits search to the list — see the isSearchMode branch in handleKeyDown).
  useKeybinding('settings:close', handleSaveAndClose, {
    context: 'Settings',
    isActive: showSubmenu === null && !isSearchMode && !headerFocused,
  })

  const toggleSetting = useCallback(() => {
    const row = settingsRows[selectedIndex]
    if (!row || row.kind === 'header' || !row.setting.onChange) {
      return
    }
    const setting = row.setting

    if (setting.type === 'boolean') {
      isDirty.current = true
      setting.onChange(!setting.value)
      if (setting.id === 'thinkingEnabled') {
        const newValue = !setting.value
        const warning = getThinkingWarningVisibilityAfterToggle({
          newValue,
          initialValue: initialThinkingEnabled.current,
          hasAssistantMessage: context.messages.some(
            m => m.type === 'assistant',
          ),
        })
        if (warning !== null) {
          setShowThinkingWarning(warning)
        }
      }
      return
    }

    if (isManagedEnumSubmenuSetting(setting.id)) {
      // managedEnum items open a submenu — isDirty is set by the submenu's
      // completion callback, not here (submenu may be cancelled).
      const submenu = getManagedSettingSubmenu(setting.id)
      if (submenu) {
        setShowSubmenu(submenu)
        setTabsHidden(true)
        return
      }
      const autoCompactSubmenu = getAutoCompactSettingSubmenu(setting.id)
      if (autoCompactSubmenu) {
        openAutoCompactNumberEditor(
          autoCompactSubmenu,
          autoCompactSubmenu === 'AutoCompactPercentage'
            ? autoCompactPercentage
            : autoCompactBuffer,
        )
        return
      }
    }

    if (setting.id === 'autoUpdatesChannel') {
      if (autoUpdaterDisabledReason) {
        setShowSubmenu('EnableAutoUpdates')
        setTabsHidden(true)
        return
      }
      const currentChannel = settingsData?.autoUpdatesChannel ?? 'latest'
      if (currentChannel === 'latest') {
        setShowSubmenu('ChannelDowngrade')
        setTabsHidden(true)
      } else {
        isDirty.current = true
        persistAutoUpdatesChannelChange('latest', setSettingsData)
      }
      return
    }

    if (setting.type === 'enum') {
      isDirty.current = true
      const nextValue = getNextEnumValue(setting.options, setting.value)
      if (nextValue !== undefined) {
        setting.onChange(nextValue)
      }
      return
    }
  }, [
    autoUpdaterDisabledReason,
    settingsRows,
    selectedIndex,
    settingsData?.autoUpdatesChannel,
    autoCompactPercentage,
    autoCompactBuffer,
    setTabsHidden,
  ])

  const moveSelection = (delta: -1 | 1): void => {
    setShowThinkingWarning(false)
    // Skip over category header rows — they are never selectable.
    const newIndex = getNextSettingSelectionIndex(
      settingsRows,
      selectedIndex,
      delta,
    )
    if (newIndex === null) return
    setSelectedIndex(newIndex)
    adjustScrollOffset(newIndex)
  }

  useKeybindings(
    {
      'select:previous': () => {
        if (selectedIndex <= firstSettingIndex) {
          // ↑ at the first setting row enters search mode so users can
          // type-to-filter after reaching the list boundary. Wheel-up
          // (scroll:lineUp) clamps instead — overshoot shouldn't move focus
          // away from the list.
          setShowThinkingWarning(false)
          setIsSearchMode(true)
          setScrollOffset(0)
        } else {
          moveSelection(-1)
        }
      },
      'select:next': () => moveSelection(1),
      // Wheel. ScrollKeybindingHandler's scroll:line* returns false (not
      // consumed) when the ScrollBox content fits — which it always does
      // here because the list is paginated (slice). The event falls through
      // to this handler which navigates the list, clamping at boundaries.
      'scroll:lineUp': () => moveSelection(-1),
      'scroll:lineDown': () => moveSelection(1),
      'select:accept': toggleSetting,
      'settings:search': () => {
        setIsSearchMode(true)
        setSearchQuery('')
      },
    },
    {
      context: 'Settings',
      isActive: showSubmenu === null && !isSearchMode && !headerFocused,
    },
  )

  // Combined key handling across search/list modes. Branch order mirrors
  // the original useInput gate priority: submenu and header short-circuit
  // first (their own handlers own input), then search vs. list.
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (showSubmenu !== null) return
      if (headerFocused) return
      // Search mode: Esc clears then exits, Enter/↓ moves to the list.
      if (isSearchMode) {
        // Hook editing (chars, kill/yank, up→header) — runs first, on the
        // emitter channel. The escape/return branches below share its exit
        // semantics.
        searchInputKeyDown(e)
        if (e.key === 'escape') {
          e.preventDefault()
          if (searchQuery.length > 0) {
            setSearchQuery('')
          } else {
            setIsSearchMode(false)
          }
          return
        }
        if (e.key === 'return' || e.key === 'down' || e.key === 'wheeldown') {
          e.preventDefault()
          setIsSearchMode(false)
          setSelectedIndex(firstSettingIndex)
          setScrollOffset(0)
        }
        return
      }
      // List mode: left/right/tab cycle the selected option's value. Tab
      // switching is header-only (see headerFocused in Settings.tsx).
      if (e.key === 'left' || e.key === 'right' || e.key === 'tab') {
        e.preventDefault()
        toggleSetting()
        return
      }
      // Fallback: printable characters (other than those bound to actions)
      // enter search mode. Carve out j/k// — useKeybindings (still on the
      // useInput path) consumes these via stopImmediatePropagation, but
      // onKeyDown dispatches independently so we must skip them explicitly.
      if (e.ctrl || e.meta) return
      if (e.key === 'j' || e.key === 'k' || e.key === '/') return
      if (e.key.length === 1 && e.key !== ' ') {
        e.preventDefault()
        setIsSearchMode(true)
        setSearchQuery(e.key)
      }
    },
    [
      showSubmenu,
      headerFocused,
      isSearchMode,
      searchQuery,
      setSearchQuery,
      searchInputKeyDown,
      toggleSetting,
    ],
  )

  return (
    <Box
      flexDirection="column"
      width="100%"
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      {showSubmenu === 'Theme' ? (
        <>
          <ThemePickerPanel
            onThemeSelect={setting => {
              isDirty.current = true
              handleSettingChange('theme', setting)
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            hideEscToCancel
            skipExitHandling={true} // Skip exit handling as Config already handles it
            syntaxHighlightingDisabled={syntaxHighlightingDisabled}
            // Mirrors components/ThemePicker.tsx's adapter wiring: persist to
            // the settings file, then push into AppState.settings.
            onSetSyntaxHighlightingDisabled={disabled => {
              persistSyntaxHighlightingDisabled(disabled)
              onAppStateSettingsPatch({ syntaxHighlightingDisabled: disabled })
            }}
          />
          <Box>
            <Text dimColor italic>
              <Byline>
                <KeyboardShortcutHint shortcut="Enter" action="select" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  description="cancel"
                />
              </Byline>
            </Text>
          </Box>
        </>
      ) : showSubmenu === 'Model' ? (
        <>
          <ModelPickerPanel
            initial={mainLoopModel}
            isFastMode={fastMode}
            onSelect={(model, _effort) => {
              isDirty.current = true
              handleSettingChange('model', model)
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            showFastModeNotice={getModelPickerShowFastModeNotice({
              fastMode,
              mainLoopModel,
            })}
          />
          <Text dimColor>
            <Byline>
              <KeyboardShortcutHint shortcut="Enter" action="confirm" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="cancel"
              />
            </Byline>
          </Text>
        </>
      ) : showSubmenu === 'ExternalIncludes' ? (
        <>
          <ClaudeMdExternalIncludesDialog
            onDone={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            externalIncludes={externalIncludesView.externalIncludes}
          />
          <Text dimColor>
            <Byline>
              <KeyboardShortcutHint shortcut="Enter" action="confirm" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="disable external includes"
              />
            </Byline>
          </Text>
        </>
      ) : showSubmenu === 'McpServers' ? (
        <MCPSettingsPanel
          mcpClients={mcpClients}
          mcpTools={mcpTools}
          mcpCommands={mcpCommands}
          mcpResources={mcpResources}
          agentDefinitions={agentDefinitions}
          onReconnect={onReconnect}
          onToggleEnabled={onToggleEnabled}
          onServerDisconnected={onServerDisconnected}
          onComplete={(msg, options) => {
            setShowSubmenu(null)
            setTabsHidden(false)
            // onComplete doubles as "back" (no message) and as a terminal
            // result (no servers configured, an action just completed).
            // Terminal results end the whole dialog, same as /mcp.
            if (msg) {
              onClose(msg, options)
            }
          }}
        />
      ) : showSubmenu === 'AutoCompactPercentage' ||
        showSubmenu === 'AutoCompactBuffer' ? (
        <Dialog
          title={getAutoCompactDialogTitle(getActiveAutoCompactSubmenu()!)}
          onCancel={() => {
            setShowSubmenu(null)
            setTabsHidden(false)
          }}
          hideBorder
          hideInputGuide
        >
          <Box flexDirection="column">
            <Text dimColor>
              {getAutoCompactHelpText(getActiveAutoCompactSubmenu()!)}
            </Text>
            <Box flexDirection="row" gap={1} marginTop={1}>
              <Text>&gt;</Text>
              <TextInput
                value={numericInput}
                onChange={handleAutoCompactNumberChange}
                onSubmit={handleAutoCompactNumberSubmit}
                focus={true}
                showCursor={true}
                columns={24}
                cursorOffset={numericInputCursorOffset}
                onChangeCursorOffset={setNumericInputCursorOffset}
                inputFilter={input => input.replace(/\D/g, '')}
              />
              <Text dimColor>
                {getAutoCompactUnit(getActiveAutoCompactSubmenu()!)}
              </Text>
            </Box>
            {numericInputWarning && (
              <Text color="warning">{numericInputWarning}</Text>
            )}
            {numericInputError && (
              <Text color="error">{numericInputError}</Text>
            )}
            <Text dimColor>
              <Byline>
                <KeyboardShortcutHint shortcut="Enter" action="save" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  description="cancel"
                />
              </Byline>
            </Text>
          </Box>
        </Dialog>
      ) : showSubmenu === 'EnableAutoUpdates' ? (
        <Dialog
          title="Enable Auto-Updates"
          onCancel={() => {
            setShowSubmenu(null)
            setTabsHidden(false)
          }}
          hideBorder
          hideInputGuide
        >
          {autoUpdaterDisabledReason ? (
            <>
              <Text>
                {autoUpdaterDisabledReason.type === 'env'
                  ? 'Auto-updates are controlled by an environment variable and cannot be changed here.'
                  : 'Auto-updates are disabled in development builds.'}
              </Text>
              {autoUpdaterDisabledReason.type === 'env' && (
                <Text dimColor>
                  Unset {autoUpdaterDisabledReason.envVar} to re-enable
                  auto-updates.
                </Text>
              )}
            </>
          ) : (
            <Select
              options={[
                {
                  label: 'Enable with latest channel',
                  value: 'latest',
                },
                {
                  label: 'Enable with stable channel',
                  value: 'stable',
                },
              ]}
              onChange={(channel: string) => {
                isDirty.current = true
                setShowSubmenu(null)
                setTabsHidden(false)

                persistAutoUpdatesChannelChange(
                  channel as 'latest' | 'stable',
                  setSettingsData,
                )
              }}
            />
          )}
        </Dialog>
      ) : showSubmenu === 'ChannelDowngrade' ? (
        <ChannelDowngradeDialog
          currentVersion={MACRO.VERSION}
          onChoice={(choice: ChannelDowngradeChoice) => {
            setShowSubmenu(null)
            setTabsHidden(false)

            if (choice === 'cancel') {
              return
            }

            isDirty.current = true
            persistChannelDowngradeChoice(
              choice,
              MACRO.VERSION,
              setSettingsData,
            )
          }}
        />
      ) : (
        <Box
          flexDirection="column"
          gap={1}
          marginY={insideModal ? undefined : 1}
        >
          <SearchBox
            query={searchQuery}
            isFocused={isSearchMode && !headerFocused}
            isTerminalFocused={isTerminalFocused}
            cursorOffset={searchCursorOffset}
            placeholder="Search settings…"
          />
          <Box flexDirection="column">
            {settingsRows.length === 0 ? (
              <Text dimColor italic>
                No settings match &quot;{searchQuery}&quot;
              </Text>
            ) : (
              <>
                {scrollOffset > 0 && (
                  <Text dimColor>
                    {figures.arrowUp} {scrollOffset} more above
                  </Text>
                )}
                {settingsRows
                  .slice(scrollOffset, scrollOffset + maxVisible)
                  .map((row, i) => {
                    const actualIndex = scrollOffset + i

                    if (row.kind === 'header') {
                      return (
                        <Box key={row.id} marginTop={i === 0 ? 0 : 1}>
                          <Text dimColor bold>
                            {row.label}
                          </Text>
                        </Box>
                      )
                    }

                    const setting = row.setting
                    const isSelected =
                      actualIndex === selectedIndex &&
                      !headerFocused &&
                      !isSearchMode

                    return (
                      <React.Fragment key={setting.id}>
                        <Box>
                          <Box width={44}>
                            <Text color={isSelected ? 'suggestion' : undefined}>
                              {isSelected ? figures.pointer : ' '}{' '}
                              {setting.label}
                            </Text>
                          </Box>
                          <Box key={isSelected ? 'selected' : 'unselected'}>
                            {(() => {
                              const display = getSettingValueDisplay(
                                setting,
                                autoUpdaterDisabledReason,
                              )
                              const color = isSelected
                                ? 'suggestion'
                                : undefined
                              switch (display.kind) {
                                case 'boolean':
                                  return (
                                    <>
                                      <Text color={color}>
                                        {setting.value.toString()}
                                      </Text>
                                      {showThinkingWarning &&
                                        setting.id === 'thinkingEnabled' && (
                                          <Text color="warning">
                                            {' '}
                                            Changing thinking mode
                                            mid-conversation will increase
                                            latency and may reduce quality.
                                          </Text>
                                        )}
                                    </>
                                  )
                                case 'theme':
                                  return (
                                    <Text color={color}>{display.label}</Text>
                                  )
                                case 'notif-channel':
                                  return (
                                    <Text color={color}>
                                      {display.channel.text}
                                      {display.channel.hint ? (
                                        <Text dimColor>
                                          {' '}
                                          {display.channel.hint}
                                        </Text>
                                      ) : null}
                                    </Text>
                                  )
                                case 'permission-mode':
                                  return (
                                    <Text color={color}>{display.title}</Text>
                                  )
                                case 'auto-updates-disabled':
                                  return (
                                    <Box flexDirection="column">
                                      <Text color={color}>disabled</Text>
                                      <Text dimColor>
                                        (
                                        {formatAutoUpdaterDisabledReason(
                                          display.reason,
                                        )}
                                        )
                                      </Text>
                                    </Box>
                                  )
                                case 'text':
                                  return (
                                    <Text color={color}>{display.text}</Text>
                                  )
                              }
                            })()}
                          </Box>
                        </Box>
                      </React.Fragment>
                    )
                  })}
                {scrollOffset + maxVisible < settingsRows.length && (
                  <Text dimColor>
                    {figures.arrowDown}{' '}
                    {settingsRows.length - scrollOffset - maxVisible} more below
                  </Text>
                )}
              </>
            )}
          </Box>
          {headerFocused ? (
            <Text dimColor>
              <Byline>
                <KeyboardShortcutHint shortcut="←/→ tab" action="switch" />
                <KeyboardShortcutHint shortcut="↓" action="return" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  description="close"
                />
              </Byline>
            </Text>
          ) : isSearchMode ? (
            <Text dimColor>
              <Byline>
                <Text>Type to filter</Text>
                <KeyboardShortcutHint shortcut="Enter/↓" action="select" />
                <KeyboardShortcutHint shortcut="↑" action="tabs" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  description="clear"
                />
              </Byline>
            </Text>
          ) : (
            <Text dimColor>
              <Byline>
                <ConfigurableShortcutHint
                  action="select:accept"
                  context="Settings"
                  description="change"
                />
                <ConfigurableShortcutHint
                  action="settings:close"
                  context="Settings"
                  description="save"
                />
                <ConfigurableShortcutHint
                  action="settings:search"
                  context="Settings"
                  description="search"
                />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  description="cancel"
                />
              </Byline>
            </Text>
          )}
        </Box>
      )}
    </Box>
  )
}
