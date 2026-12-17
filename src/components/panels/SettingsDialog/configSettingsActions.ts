/**
 * Domain reads/actions for the Config settings tab: snapshots, settings
 * persistence, revert payloads, and the setting-change dispatcher. Components
 * wire state setters/callbacks into these actions.
 */
import {
  getAutoUpdaterDisabledReason,
  getCurrentProjectConfig,
  getGlobalConfig,
  saveGlobalConfig,
  type AutoUpdaterDisabledReason,
} from '../../../utils/config.js'
import {
  getExternalClaudeMdIncludes,
  type MemoryFileInfo,
  hasExternalClaudeMdIncludes,
} from 'src/utils/claudemd.js'
import {
  isFastModeAvailable,
  isFastModeSupportedByModel,
} from '../../../utils/fastMode.js'
import {
  hasAccessToIDEExtensionDiffFeature,
  isSupportedTerminal,
} from '../../../utils/ide.js'
import { isBilledAsExtraUsage } from '../../../utils/extraUsage.js'
import { logError } from '../../../utils/log.js'
import { modelDisplayString } from '../../../utils/model/model.js'
import type { ModelSetting } from '../../../utils/model/model.js'
import type { MCPServerConnection } from '../../../services/mcp/types.js'
import { isAutoModeGateEnabled } from '../../../utils/permissions/permissionSetup.js'
import {
  getInitialSettings,
  getSettingsForSource,
  updateSettingsForSource,
} from '../../../utils/settings/settings.js'
import type { SettingsJson } from '../../../utils/settings/types.js'
import type { ThemeSetting } from '../../../utils/theme.js'
import { getUserMsgOptIn, setUserMsgOptIn } from '../../../bootstrap/state.js'
import {
  buildAutoUpdatesChannelSettings,
  buildChannelDowngradeSettings,
  type AppStateSettingsPatch,
  type AutoCompactSubmenu,
  type ChannelDowngradeChoice,
  type ConfigSettingChangeValue,
  formatAutoModeDuringPlanChangeMessage,
  formatDefaultViewChangeMessage,
  formatPermissionModeChangeMessage,
  getAutoCompactSettingsPatch,
  getModelChangeMessage,
  normalizeDefaultPermissionMode,
  toDefaultPermissionModeStateValue,
} from './configSettingsModel.js'

export type SettingsDataUpdater = (
  updater: (prev: SettingsJson) => SettingsJson,
) => void

export type ConfigSettingCallbacks = {
  onAppStateSettingsPatch: (patch: AppStateSettingsPatch) => void
  onMainModelChange: (value: string | null) => void
  onVerboseChange: (value: boolean) => void
  onThinkingEnabledChange: (enabled: boolean) => void
  onPromptSuggestionChange: (enabled: boolean) => void
  onBriefOnlyChange: (isBriefOnly: boolean) => void
  onReconcilePlanAutoMode: () => void
  onThemeChange: (setting: ThemeSetting) => void
}

// ---- Domain reads / snapshots ----

export function hasApprovedExternalIncludes(): boolean {
  return !!getCurrentProjectConfig().hasClaudeMdExternalIncludesApproved
}

export function getExternalIncludesView(memoryFiles: MemoryFileInfo[]): {
  shouldShowExternalIncludesToggle: boolean
  externalIncludes: ReturnType<typeof getExternalClaudeMdIncludes>
} {
  return {
    shouldShowExternalIncludesToggle: hasExternalClaudeMdIncludes(memoryFiles),
    externalIncludes: getExternalClaudeMdIncludes(memoryFiles),
  }
}

export function getConfigEnvironmentFlags(mcpClients: MCPServerConnection[]): {
  isConnectedToIde: boolean
  isSupportedTerminal: boolean
  showAutoInDefaultModePicker: boolean
  showDefaultViewPicker: boolean
} {
  // Chat/Transcript view picker is visible to entitled users (pass the GB
  // gate) even if they haven't opted in this session — it IS the persistent
  // opt-in. 'chat' written here is read at next startup by main.tsx which
  // sets userMsgOptIn if still entitled.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const showDefaultViewPicker = (
    require('../../../tools/BriefTool/BriefTool.js') as typeof import('../../../tools/BriefTool/BriefTool.js')
  ).isBriefEntitled()
  /* eslint-enable @typescript-eslint/no-require-imports */
  return {
    isConnectedToIde: hasAccessToIDEExtensionDiffFeature(mcpClients),
    isSupportedTerminal: isSupportedTerminal(),
    showAutoInDefaultModePicker: isAutoModeGateEnabled(),
    showDefaultViewPicker,
  }
}

export function getModelPickerShowFastModeNotice({
  fastMode,
  mainLoopModel,
}: {
  fastMode: boolean
  mainLoopModel: ModelSetting
}): boolean {
  return (
    fastMode &&
    isFastModeSupportedByModel(mainLoopModel) &&
    isFastModeAvailable()
  )
}

// ---- Settings persistence actions ----

export function persistSyntaxHighlightingDisabled(disabled: boolean): void {
  updateSettingsForSource('userSettings', {
    syntaxHighlightingDisabled: disabled,
  })
}

export function persistAutoCompactNumber(
  submenu: AutoCompactSubmenu,
  parsedValue: number,
  setSettingsData: SettingsDataUpdater,
): void {
  const patch = getAutoCompactSettingsPatch(submenu, parsedValue)
  updateSettingsForSource('userSettings', patch)
  setSettingsData(prev => ({ ...prev, ...patch }))
}

export function persistDefaultPermissionMode(
  mode: string,
  currentSettings: SettingsJson | undefined,
  setSettingsData: SettingsDataUpdater,
): { ok: boolean; message?: string } {
  const validatedMode = normalizeDefaultPermissionMode(mode)
  const result = updateSettingsForSource('userSettings', {
    permissions: {
      ...currentSettings?.permissions,
      defaultMode: validatedMode,
    },
  })
  if (result.error) {
    logError(result.error)
    return { ok: false }
  }
  const stateValue = toDefaultPermissionModeStateValue(validatedMode)
  setSettingsData(prev => ({
    ...prev,
    permissions: {
      ...prev?.permissions,
      defaultMode: stateValue,
    },
  }))
  return { ok: true, message: formatPermissionModeChangeMessage(mode) }
}

export function persistDefaultViewChange(
  selected: string,
  setSettingsData: SettingsDataUpdater,
  callbacks: Pick<ConfigSettingCallbacks, 'onBriefOnlyChange'>,
): string {
  const defaultView =
    selected === 'default' ? undefined : (selected as 'chat' | 'transcript')
  updateSettingsForSource('localSettings', { defaultView })
  setSettingsData(prev => ({ ...prev, defaultView }))
  const nextBrief = defaultView === 'chat'
  callbacks.onBriefOnlyChange(nextBrief)
  // Keep userMsgOptIn in sync so the tool list follows the view.
  // Two-way now (same as /brief) — accepting a cache invalidation
  // is better than leaving the tool on after switching away.
  // Reverted on Escape via initialUserMsgOptIn snapshot.
  setUserMsgOptIn(nextBrief)
  return formatDefaultViewChangeMessage(selected)
}

export function persistAutoUpdatesChannelChange(
  channel: 'latest' | 'stable',
  setSettingsData: SettingsDataUpdater,
): void {
  const newSettings = buildAutoUpdatesChannelSettings(channel)
  updateSettingsForSource('userSettings', newSettings)
  setSettingsData(prev => ({ ...prev, ...newSettings }))
}

export function persistChannelDowngradeChoice(
  choice: ChannelDowngradeChoice,
  currentVersion: string,
  setSettingsData: SettingsDataUpdater,
): void {
  const newSettings = buildChannelDowngradeSettings(choice, currentVersion)
  if (!newSettings) {
    return
  }
  updateSettingsForSource('userSettings', newSettings)
  setSettingsData(prev => ({ ...prev, ...newSettings }))
}

export function restoreUserMsgOptInIfChanged(initialValue: boolean): void {
  if (getUserMsgOptIn() !== initialValue) {
    setUserMsgOptIn(initialValue)
  }
}

export function revertConfigSettingsPersistence({
  initialGlobalConfig,
  initialLocalSettings,
  initialUserSettings,
}: {
  initialGlobalConfig: ReturnType<typeof getGlobalConfig>
  initialLocalSettings: SettingsJson | null
  initialUserSettings: SettingsJson | null
}): void {
  // Global config: full overwrite from snapshot. saveGlobalConfig skips if
  // the returned ref equals current (test mode checks ref; prod writes to
  // disk but content is identical).
  saveGlobalConfig(() => initialGlobalConfig)
  const il = initialLocalSettings
  updateSettingsForSource('localSettings', {
    spinnerTipsEnabled: il?.spinnerTipsEnabled,
    prefersReducedMotion: il?.prefersReducedMotion,
    defaultView: il?.defaultView,
  })
  const iu = initialUserSettings
  updateSettingsForSource('userSettings', {
    verbose: iu?.verbose,
    showTurnDuration: iu?.showTurnDuration,
    showInjectedContext: iu?.showInjectedContext,
    respectGitignore: iu?.respectGitignore,
    copyFullResponse: iu?.copyFullResponse,
    copyOnSelect: iu?.copyOnSelect,
    taskCompleteNotifEnabled: iu?.taskCompleteNotifEnabled,
    inputNeededNotifEnabled: iu?.inputNeededNotifEnabled,
    agentPushNotifEnabled: iu?.agentPushNotifEnabled,
    editorMode: iu?.editorMode,
    diffTool: iu?.diffTool,
    autoConnectIde: iu?.autoConnectIde,
    autoInstallIdeExtension: iu?.autoInstallIdeExtension,
    fileCheckpointingEnabled: iu?.fileCheckpointingEnabled,
    terminalProgressBarEnabled: iu?.terminalProgressBarEnabled,
    showStatusInTerminalTab: iu?.showStatusInTerminalTab,
    speculationEnabled: iu?.speculationEnabled,
    permissionExplainerEnabled: iu?.permissionExplainerEnabled,
    prStatusFooterEnabled: iu?.prStatusFooterEnabled,
    todoFeatureEnabled: iu?.todoFeatureEnabled,
    showExpandedTodos: iu?.showExpandedTodos,
    showAgentPanel: iu?.showAgentPanel,
    messageIdleNotifThresholdMs: iu?.messageIdleNotifThresholdMs,
    preferredNotifChannel: iu?.preferredNotifChannel,
    alwaysThinkingEnabled: iu?.alwaysThinkingEnabled,
    autoCompactEnabled: iu?.autoCompactEnabled,
    autoCompactPercentage: iu?.autoCompactPercentage,
    autoCompactBuffer: iu?.autoCompactBuffer,
    promptSuggestionEnabled: iu?.promptSuggestionEnabled,
    autoUpdatesChannel: iu?.autoUpdatesChannel,
    minimumVersion: iu?.minimumVersion,
    autoMode: iu?.autoMode,
    useAutoModeDuringPlan: (
      iu as { useAutoModeDuringPlan?: boolean } | undefined
    )?.useAutoModeDuringPlan,
    // ThemePicker's Ctrl+T writes this key directly — include it so the
    // disk state reverts along with the in-memory AppState.settings restore.
    syntaxHighlightingDisabled: iu?.syntaxHighlightingDisabled,
    // permissions: the defaultMode onChange (above) spreads the MERGED
    // settingsData.permissions into userSettings — project/policy allow/deny
    // arrays can leak to disk. Spread the full initial snapshot so the
    // mergeWith array-customizer (settings.ts:375) replaces leaked arrays.
    // Explicitly include defaultMode so undefined triggers the customizer's
    // delete path even when iu.permissions lacks that key.
    permissions:
      iu?.permissions === undefined
        ? undefined
        : { ...iu.permissions, defaultMode: iu.permissions.defaultMode },
    crossProjectResume: iu?.crossProjectResume,
    alwaysDebugLog: iu?.alwaysDebugLog,
    memoryUsageIndicator: iu?.memoryUsageIndicator,
    shellSessionId: iu?.shellSessionId,
    numericEffort: iu?.numericEffort,
    mockRateLimits: iu?.mockRateLimits,
    errorLogSink: iu?.errorLogSink,
  })
}

// ---- Setting change dispatcher ----

export function applyConfigSettingChange({
  id,
  value,
  settingsData,
  changes,
  setSettingsData,
  setChangeMessage,
  callbacks,
}: {
  id: string
  value: ConfigSettingChangeValue
  settingsData: SettingsJson | undefined
  changes: { [key: string]: string }
  setSettingsData: SettingsDataUpdater
  setChangeMessage: (key: string, message: string | null) => void
  callbacks: ConfigSettingCallbacks
}): void {
  const updateUserSettings = (settings: SettingsJson): void => {
    updateSettingsForSource('userSettings', settings)
    setSettingsData(prev => ({ ...prev, ...settings }))
  }
  const updateLocalSettings = (settings: SettingsJson): void => {
    updateSettingsForSource('localSettings', settings)
    setSettingsData(prev => ({ ...prev, ...settings }))
  }

  switch (id) {
    case 'autoCompactEnabled':
      updateUserSettings({ autoCompactEnabled: value as boolean })
      return
    case 'spinnerTipsEnabled':
      updateLocalSettings({ spinnerTipsEnabled: value as boolean })
      return
    case 'prefersReducedMotion':
      updateLocalSettings({ prefersReducedMotion: value as boolean })
      callbacks.onAppStateSettingsPatch({
        prefersReducedMotion: value as boolean,
      })
      return
    case 'thinkingEnabled':
      callbacks.onThinkingEnabledChange(value as boolean)
      updateSettingsForSource('userSettings', {
        alwaysThinkingEnabled: value as boolean,
      })
      return
    case 'promptSuggestionEnabled':
      callbacks.onPromptSuggestionChange(value as boolean)
      updateSettingsForSource('userSettings', {
        promptSuggestionEnabled: value as boolean,
      })
      return
    case 'destructiveCommandWarning':
      updateUserSettings({ destructiveCommandWarning: value as boolean })
      return
    case 'autoMode': {
      const enabled = value as boolean
      updateSettingsForSource('userSettings', { autoMode: { enabled } })
      setSettingsData(prev => ({
        ...prev,
        autoMode: { ...prev?.autoMode, enabled },
      }))
      return
    }
    case 'streamingToolExecution':
      updateUserSettings({ streamingToolExecution: value as boolean })
      return
    case 'sessionMemory':
      updateUserSettings({ sessionMemory: value as boolean })
      return
    case 'planModeInterviewPhase':
      updateUserSettings({
        planModeInterviewPhase: value ? true : false,
      })
      return
    case 'verificationNudge':
      updateUserSettings({ verificationNudge: value as boolean })
      return
    case 'contentReplacementState':
      updateUserSettings({ contentReplacementState: value as boolean })
      return
    case 'crossProjectResume':
      updateUserSettings({ crossProjectResume: value as boolean })
      return
    case 'alwaysDebugLog':
      updateUserSettings({ alwaysDebugLog: value as boolean })
      return
    case 'memoryUsageIndicator':
      updateUserSettings({ memoryUsageIndicator: value as boolean })
      return
    case 'shellSessionId':
      updateUserSettings({ shellSessionId: value as boolean })
      return
    case 'numericEffort':
      updateUserSettings({ numericEffort: value as boolean })
      return
    case 'mockRateLimits':
      updateUserSettings({ mockRateLimits: value as boolean })
      return
    case 'errorLogSink':
      updateUserSettings({ errorLogSink: value as boolean })
      return
    case 'speculationEnabled':
      updateUserSettings({ speculationEnabled: value as boolean })
      return
    case 'fileCheckpointingEnabled':
      updateUserSettings({ fileCheckpointingEnabled: value as boolean })
      return
    case 'verbose': {
      const enabled = value as boolean
      updateUserSettings({ verbose: enabled })
      callbacks.onVerboseChange(enabled)
      if ('verbose' in changes) {
        setChangeMessage('verbose', null)
      } else {
        setChangeMessage(
          'verbose',
          enabled ? 'Enabled verbose output' : 'Disabled verbose output',
        )
      }
      return
    }
    case 'terminalProgressBarEnabled':
      updateUserSettings({ terminalProgressBarEnabled: value as boolean })
      return
    case 'showStatusInTerminalTab':
      updateUserSettings({ showStatusInTerminalTab: value as boolean })
      return
    case 'showTurnDuration':
      updateUserSettings({ showTurnDuration: value as boolean })
      return
    case 'showInjectedContext':
      updateUserSettings({ showInjectedContext: value as boolean })
      // /config writes are internal, so the settings watcher suppresses them
      // (consumeInternalWrite) and AppState never refreshes on its own. Push
      // it so the transcript behind the dialog reacts immediately. Escape
      // restores it from the adapter's mount-time AppState snapshot in
      // revertChanges.
      callbacks.onAppStateSettingsPatch({
        showInjectedContext: value as boolean,
      })
      return
    case 'defaultPermissionMode': {
      const result = persistDefaultPermissionMode(
        value as string,
        settingsData,
        setSettingsData,
      )
      if (result.message) {
        setChangeMessage('defaultPermissionMode', result.message)
      }
      return
    }
    case 'useAutoModeDuringPlan': {
      const enabled = value as boolean
      updateUserSettings({ useAutoModeDuringPlan: enabled })
      // Internal writes suppress the file watcher, so
      // applySettingsChange won't fire. Reconcile directly so
      // mid-plan toggles take effect immediately.
      callbacks.onReconcilePlanAutoMode()
      setChangeMessage(
        'useAutoModeDuringPlan',
        formatAutoModeDuringPlanChangeMessage(enabled),
      )
      return
    }
    case 'respectGitignore':
      updateUserSettings({ respectGitignore: value as boolean })
      return
    case 'copyFullResponse':
      updateUserSettings({ copyFullResponse: value as boolean })
      return
    case 'copyOnSelect':
      updateUserSettings({ copyOnSelect: value as boolean })
      return
    case 'theme':
      callbacks.onThemeChange(value as ThemeSetting)
      return
    case 'notifChannel':
      updateUserSettings({
        preferredNotifChannel: value as SettingsJson['preferredNotifChannel'],
      })
      return
    case 'taskCompleteNotifEnabled':
      updateUserSettings({ taskCompleteNotifEnabled: value as boolean })
      return
    case 'inputNeededNotifEnabled':
      updateUserSettings({ inputNeededNotifEnabled: value as boolean })
      return
    case 'agentPushNotifEnabled':
      updateUserSettings({ agentPushNotifEnabled: value as boolean })
      return
    case 'scheduledTasksEnabled':
      updateUserSettings({ scheduledTasksEnabled: value as boolean })
      return
    case 'coordinatorMode':
      updateUserSettings({ coordinatorMode: value as boolean })
      return
    case 'assistantEnabled':
      updateUserSettings({
        assistant: { ...settingsData?.assistant, enabled: value as boolean },
      })
      return
    case 'messageActionsEnabled':
      updateUserSettings({ messageActionsEnabled: value as boolean })
      return
    case 'backgroundTasksEnabled':
      updateUserSettings({ backgroundTasksEnabled: value as boolean })
      return
    case 'unattendedRetry':
      updateUserSettings({ unattendedRetry: value as boolean })
      return
    case 'streamlinedOutput':
      updateUserSettings({ streamlinedOutput: value as boolean })
      return
    case 'briefAttachmentUpload':
      updateUserSettings({ briefAttachmentUpload: value as boolean })
      return
    case 'defaultView': {
      const message = persistDefaultViewChange(
        value as string,
        setSettingsData,
        callbacks,
      )
      setChangeMessage('defaultView', message)
      return
    }
    case 'editorMode':
      updateUserSettings({ editorMode: value as SettingsJson['editorMode'] })
      return
    case 'prStatusFooterEnabled':
      updateUserSettings({ prStatusFooterEnabled: value as boolean })
      return
    case 'model': {
      const modelValue = value as string | null
      callbacks.onMainModelChange(modelValue)
      setChangeMessage(
        'model',
        getModelChangeMessage(
          modelValue,
          modelDisplayString(modelValue),
          isBilledAsExtraUsage(modelValue, false),
        ),
      )
      return
    }
    case 'diffTool':
      updateUserSettings({ diffTool: value as SettingsJson['diffTool'] })
      return
    case 'autoConnectIde':
      updateUserSettings({ autoConnectIde: value as boolean })
      return
    case 'autoInstallIdeExtension':
      updateUserSettings({ autoInstallIdeExtension: value as boolean })
      return
    default:
      return
  }
}
