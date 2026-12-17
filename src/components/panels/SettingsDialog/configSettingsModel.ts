/**
 * Pure view-model/domain helpers for the Config settings tab: formatting,
 * validation, classification, change summaries, and the settings-item builder.
 * No React or store imports so the rules are unit-testable standalone.
 */
import chalk from 'chalk'
import {
  DEFAULT_AUTO_COMPACT_BUFFER,
  DEFAULT_AUTO_COMPACT_PERCENTAGE,
  MAX_AUTO_COMPACT_PERCENTAGE,
  MIN_AUTO_COMPACT_PERCENTAGE,
} from '../../../services/compact/autoCompactConfig.js'
import type { MCPServerConnection } from '../../../services/mcp/types.js'
import {
  PERMISSION_MODES,
  isExternalPermissionMode,
  permissionModeFromString,
  permissionModeTitle,
  toExternalPermissionMode,
  type ExternalPermissionMode,
  type PermissionMode,
} from '../../../utils/permissions/PermissionMode.js'
import {
  formatAutoUpdaterDisabledReason,
  type AutoUpdaterDisabledReason,
} from '../../../utils/config.js'
import type { ModelSetting } from '../../../utils/model/model.js'
import type { SettingsJson } from '../../../utils/settings/types.js'
import type { ThemeSetting } from '../../../utils/theme.js'
import type { Setting, SettingCategory } from './settingsRows.js'

export type AppStateSettingsPatch = {
  prefersReducedMotion?: boolean
  showInjectedContext?: boolean
  syntaxHighlightingDisabled?: boolean
}

export type SubMenu =
  | 'Theme'
  | 'Model'
  | 'ExternalIncludes'
  | 'ChannelDowngrade'
  | 'EnableAutoUpdates'
  | 'AutoCompactPercentage'
  | 'AutoCompactBuffer'
  | 'McpServers'

export type ChannelDowngradeChoice = 'downgrade' | 'stay' | 'cancel'

export type AutoCompactSubmenu = 'AutoCompactPercentage' | 'AutoCompactBuffer'

const THEME_LABELS: Record<string, string> = {
  auto: 'Auto (match terminal)',
  dark: 'Dark mode',
  light: 'Light mode',
  'dark-daltonized': 'Dark mode (colorblind-friendly)',
  'light-daltonized': 'Light mode (colorblind-friendly)',
  'dark-ansi': 'Dark mode (ANSI colors only)',
  'light-ansi': 'Light mode (ANSI colors only)',
}

export function formatTokenCount(value: number): string {
  return value.toLocaleString()
}

export function getMCP_ServersSummary(clients: MCPServerConnection[]): string {
  // The ide connection is not a configured server — /mcp excludes it too.
  const servers = clients.filter(c => c.name !== 'ide')
  if (servers.length === 0) {
    return 'none configured'
  }
  const connected = servers.filter(c => c.type === 'connected').length
  return `${connected}/${servers.length} connected`
}

export function validateAutoCompactNumberInput(
  value: string,
  submenu: AutoCompactSubmenu | null,
): {
  parsed?: number
  warning?: string
  error?: string
} {
  if (!/^\d+$/.test(value.trim())) {
    return { error: 'Enter a whole number.' }
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    return { error: 'Enter a smaller whole number.' }
  }
  if (submenu === 'AutoCompactPercentage') {
    if (parsed > MAX_AUTO_COMPACT_PERCENTAGE) {
      return { error: `Enter ${MAX_AUTO_COMPACT_PERCENTAGE} or less.` }
    }
    if (parsed < MIN_AUTO_COMPACT_PERCENTAGE) {
      return {
        parsed: MIN_AUTO_COMPACT_PERCENTAGE,
        warning: `Values below ${MIN_AUTO_COMPACT_PERCENTAGE}% are saved as ${MIN_AUTO_COMPACT_PERCENTAGE}%.`,
      }
    }
  }
  return { parsed }
}

export function getDefaultPermissionModeOptions(
  showAutoInDefaultModePicker: boolean,
): PermissionMode[] {
  const priorityOrder: PermissionMode[] = ['default', 'plan']
  const allModes: readonly PermissionMode[] = PERMISSION_MODES
  const excluded: PermissionMode[] = ['bypassPermissions']
  if (!showAutoInDefaultModePicker) {
    excluded.push('auto')
  }
  return [
    ...priorityOrder,
    ...allModes.filter(
      m => !priorityOrder.includes(m) && !excluded.includes(m),
    ),
  ]
}

export function normalizeDefaultPermissionMode(
  mode: string,
): ExternalPermissionMode {
  const parsedMode = permissionModeFromString(mode)
  return isExternalPermissionMode(parsedMode)
    ? toExternalPermissionMode(parsedMode)
    : (parsedMode as ExternalPermissionMode)
}

export function toDefaultPermissionModeStateValue(
  validatedMode: ExternalPermissionMode,
): (typeof PERMISSION_MODES)[number] {
  // validatedMode is typed as the wide PermissionMode union but at
  // runtime is always a PERMISSION_MODES member (the options dropdown
  // is built from that array), so this narrowing is sound.
  return validatedMode as (typeof PERMISSION_MODES)[number]
}

export function formatPermissionModeChangeMessage(mode: string): string {
  return `Set default permission mode to ${chalk.bold(mode)}`
}

export function formatDefaultViewChangeMessage(selected: string): string {
  return selected === 'default'
    ? 'Reset default view to transcript'
    : `Set default view to ${chalk.bold(selected)}`
}

export function formatAutoModeDuringPlanChangeMessage(
  useAutoModeDuringPlan: boolean,
): string {
  return useAutoModeDuringPlan
    ? 'Enabled use auto mode during plan'
    : 'Disabled use auto mode during plan'
}

export function getThemeLabel(value: string): string {
  return THEME_LABELS[value] ?? value
}

export type NotifChannelDisplay = {
  text: string
  hint?: string
}

export function getNotifChannelDisplay(value: string): NotifChannelDisplay {
  switch (value) {
    case 'auto':
      return { text: 'Auto' }
    case 'iterm2':
      return { text: 'iTerm2', hint: '(OSC 9)' }
    case 'terminal_bell':
      return { text: 'Terminal Bell', hint: '(\\a)' }
    case 'kitty':
      return { text: 'Kitty', hint: '(OSC 99)' }
    case 'ghostty':
      return { text: 'Ghostty', hint: '(OSC 777)' }
    case 'iterm2_with_bell':
      return { text: 'iTerm2 w/ Bell' }
    case 'notifications_disabled':
      return { text: 'Disabled' }
    default:
      return { text: value }
  }
}

export function getAutoCompactValues(settingsData: SettingsJson | undefined): {
  autoCompactEnabled: boolean
  autoCompactPercentage: number
  autoCompactBuffer: number
} {
  return {
    autoCompactEnabled: settingsData?.autoCompactEnabled ?? true,
    autoCompactPercentage:
      settingsData?.autoCompactPercentage ?? DEFAULT_AUTO_COMPACT_PERCENTAGE,
    autoCompactBuffer:
      settingsData?.autoCompactBuffer ?? DEFAULT_AUTO_COMPACT_BUFFER,
  }
}

export type SettingValueDisplay =
  | { kind: 'boolean' }
  | { kind: 'theme'; label: string }
  | { kind: 'notif-channel'; channel: NotifChannelDisplay }
  | { kind: 'permission-mode'; title: string }
  | { kind: 'auto-updates-disabled'; reason: AutoUpdaterDisabledReason }
  | { kind: 'text'; text: string }

export function getSettingValueDisplay(
  setting: Setting,
  autoUpdaterDisabledReason: AutoUpdaterDisabledReason | null,
): SettingValueDisplay {
  if (setting.type === 'boolean') {
    return { kind: 'boolean' }
  }
  if (setting.id === 'theme') {
    return { kind: 'theme', label: getThemeLabel(setting.value.toString()) }
  }
  if (setting.id === 'notifChannel') {
    return {
      kind: 'notif-channel',
      channel: getNotifChannelDisplay(setting.value.toString()),
    }
  }
  if (setting.id === 'defaultPermissionMode') {
    return {
      kind: 'permission-mode',
      title: permissionModeTitle(setting.value as PermissionMode),
    }
  }
  if (setting.id === 'autoUpdatesChannel' && autoUpdaterDisabledReason) {
    return { kind: 'auto-updates-disabled', reason: autoUpdaterDisabledReason }
  }
  return { kind: 'text', text: setting.value.toString() }
}

export function getAutoCompactDialogTitle(submenu: AutoCompactSubmenu): string {
  return submenu === 'AutoCompactPercentage'
    ? 'Auto-compact Percentage'
    : 'Auto-compact Buffer'
}

export function getAutoCompactHelpText(submenu: AutoCompactSubmenu): string {
  return submenu === 'AutoCompactPercentage'
    ? `Enter a percentage from ${MIN_AUTO_COMPACT_PERCENTAGE} to ${MAX_AUTO_COMPACT_PERCENTAGE}. Values below ${MIN_AUTO_COMPACT_PERCENTAGE} are saved as ${MIN_AUTO_COMPACT_PERCENTAGE}.`
    : 'Enter the number of tokens to reserve before auto-compact.'
}

export function getAutoCompactUnit(submenu: AutoCompactSubmenu): string {
  return submenu === 'AutoCompactPercentage' ? '%' : 'tokens'
}

export function getAutoCompactSettingsPatch(
  submenu: AutoCompactSubmenu,
  value: number,
): Partial<SettingsJson> {
  return submenu === 'AutoCompactPercentage'
    ? { autoCompactPercentage: value }
    : { autoCompactBuffer: value }
}

export function buildChannelDowngradeSettings(
  choice: ChannelDowngradeChoice,
  currentVersion: string,
): { autoUpdatesChannel: 'stable'; minimumVersion?: string } | null {
  if (choice === 'cancel') {
    return null
  }
  const newSettings: {
    autoUpdatesChannel: 'stable'
    minimumVersion?: string
  } = {
    autoUpdatesChannel: 'stable',
  }
  if (choice === 'stay') {
    // User wants to stay on current version until stable catches up
    newSettings.minimumVersion = currentVersion
  }
  return newSettings
}

export function buildAutoUpdatesChannelSettings(channel: 'latest' | 'stable'): {
  autoUpdatesChannel: 'latest' | 'stable'
  minimumVersion: undefined
} {
  return { autoUpdatesChannel: channel, minimumVersion: undefined }
}

export function getNextEnumValue(
  options: string[],
  currentValue: string,
): string | undefined {
  const currentIndex = options.indexOf(currentValue)
  const nextIndex = (currentIndex + 1) % options.length
  return options[nextIndex]
}

export function getManagedSettingSubmenu(settingId: string): SubMenu | null {
  switch (settingId) {
    case 'mcpServers':
      return 'McpServers'
    case 'theme':
      return 'Theme'
    case 'model':
      return 'Model'
    case 'showExternalIncludesDialog':
      return 'ExternalIncludes'
    default:
      return null
  }
}

export function getAutoCompactSettingSubmenu(
  settingId: string,
): AutoCompactSubmenu | null {
  switch (settingId) {
    case 'autoCompactPercentage':
      return 'AutoCompactPercentage'
    case 'autoCompactBuffer':
      return 'AutoCompactBuffer'
    default:
      return null
  }
}

export function isManagedEnumSubmenuSetting(settingId: string): boolean {
  return (
    settingId === 'theme' ||
    settingId === 'model' ||
    settingId === 'showExternalIncludesDialog' ||
    settingId === 'language' ||
    settingId === 'autoCompactPercentage' ||
    settingId === 'autoCompactBuffer' ||
    settingId === 'mcpServers'
  )
}

/**
 * Returns:
 * - `null` to leave warning visibility unchanged
 * - `false` to hide it (toggled back to initial value)
 * - `true` to show it (changed with an assistant message present)
 */
export function getThinkingWarningVisibilityAfterToggle({
  newValue,
  initialValue,
  hasAssistantMessage,
}: {
  newValue: boolean
  initialValue: boolean | undefined
  hasAssistantMessage: boolean
}): boolean | null {
  if (newValue === initialValue) {
    return false
  }
  if (hasAssistantMessage) {
    return true
  }
  return null
}

export type ConfigSettingsRow = { kind: 'header' | 'setting' }

export function clampToSelectableSettingRow<T extends ConfigSettingsRow>(
  rows: T[],
  index: number,
  firstSettingIndex: number,
): number {
  const newIndex = Math.min(Math.max(0, index), rows.length - 1)
  if (rows[newIndex]!.kind !== 'header') return newIndex
  let fwd = newIndex + 1
  while (fwd < rows.length && rows[fwd]!.kind === 'header') {
    fwd++
  }
  return fwd < rows.length ? fwd : Math.max(0, firstSettingIndex)
}

export function getScrollOffsetForSelection(
  prev: number,
  selectedIndex: number,
  maxVisible: number,
): number {
  if (selectedIndex < prev) return selectedIndex
  if (selectedIndex >= prev + maxVisible) return selectedIndex - maxVisible + 1
  return prev
}

export function getNextSettingSelectionIndex<T extends ConfigSettingsRow>(
  rows: T[],
  selectedIndex: number,
  delta: -1 | 1,
): number | null {
  let newIndex = selectedIndex + delta
  while (
    newIndex >= 0 &&
    newIndex < rows.length &&
    rows[newIndex]!.kind === 'header'
  ) {
    newIndex += delta
  }
  if (newIndex < 0 || newIndex >= rows.length) return null
  return newIndex
}

export function buildConfigChangeSummary({
  changes,
  themeSetting,
  initialThemeSetting,
  initialSettings,
  currentSettings,
}: {
  changes: { [key: string]: string }
  themeSetting: ThemeSetting
  initialThemeSetting: ThemeSetting
  initialSettings: SettingsJson | undefined
  currentSettings: SettingsJson | undefined
}): string[] {
  const formattedChanges: string[] = Object.values(changes)
  if (themeSetting !== initialThemeSetting) {
    formattedChanges.push(`Set theme to ${chalk.bold(themeSetting)}`)
  }
  const initialPreferredNotifChannel =
    initialSettings?.preferredNotifChannel ?? 'auto'
  const currentPreferredNotifChannel =
    currentSettings?.preferredNotifChannel ?? 'auto'
  if (currentPreferredNotifChannel !== initialPreferredNotifChannel) {
    formattedChanges.push(
      `Set notifications to ${chalk.bold(currentPreferredNotifChannel)}`,
    )
  }
  const initialEditorMode = initialSettings?.editorMode ?? 'normal'
  const currentEditorMode = currentSettings?.editorMode ?? 'normal'
  if (currentEditorMode !== initialEditorMode) {
    formattedChanges.push(`Set editor mode to ${chalk.bold(currentEditorMode)}`)
  }
  const initialDiffTool = initialSettings?.diffTool ?? 'auto'
  const currentDiffTool = currentSettings?.diffTool ?? 'auto'
  if (currentDiffTool !== initialDiffTool) {
    formattedChanges.push(`Set diff tool to ${chalk.bold(currentDiffTool)}`)
  }
  const initialAutoConnectIde = initialSettings?.autoConnectIde ?? false
  const currentAutoConnectIde = currentSettings?.autoConnectIde ?? false
  if (currentAutoConnectIde !== initialAutoConnectIde) {
    formattedChanges.push(
      `${currentAutoConnectIde ? 'Enabled' : 'Disabled'} auto-connect to IDE`,
    )
  }
  const initialAutoInstallIdeExtension =
    initialSettings?.autoInstallIdeExtension ?? true
  const currentAutoInstallIdeExtension =
    currentSettings?.autoInstallIdeExtension ?? true
  if (currentAutoInstallIdeExtension !== initialAutoInstallIdeExtension) {
    formattedChanges.push(
      `${currentAutoInstallIdeExtension ? 'Enabled' : 'Disabled'} auto-install IDE extension`,
    )
  }
  const initialAutoCompactEnabled = initialSettings?.autoCompactEnabled ?? true
  const currentAutoCompactEnabled = currentSettings?.autoCompactEnabled ?? true
  if (currentAutoCompactEnabled !== initialAutoCompactEnabled) {
    formattedChanges.push(
      `${currentAutoCompactEnabled ? 'Enabled' : 'Disabled'} auto-compact`,
    )
  }
  const initialAutoCompactPercentage =
    initialSettings?.autoCompactPercentage ?? DEFAULT_AUTO_COMPACT_PERCENTAGE
  const currentAutoCompactPercentage =
    currentSettings?.autoCompactPercentage ?? DEFAULT_AUTO_COMPACT_PERCENTAGE
  if (currentAutoCompactPercentage !== initialAutoCompactPercentage) {
    formattedChanges.push(
      `Set auto-compact percentage to ${chalk.bold(`${currentAutoCompactPercentage}%`)}`,
    )
  }
  const initialAutoCompactBuffer =
    initialSettings?.autoCompactBuffer ?? DEFAULT_AUTO_COMPACT_BUFFER
  const currentAutoCompactBuffer =
    currentSettings?.autoCompactBuffer ?? DEFAULT_AUTO_COMPACT_BUFFER
  if (currentAutoCompactBuffer !== initialAutoCompactBuffer) {
    formattedChanges.push(
      `Set auto-compact buffer to ${chalk.bold(`${formatTokenCount(currentAutoCompactBuffer)} tokens`)}`,
    )
  }
  if (
    (currentSettings?.respectGitignore ?? true) !==
    (initialSettings?.respectGitignore ?? true)
  ) {
    formattedChanges.push(
      `${(currentSettings?.respectGitignore ?? true) ? 'Enabled' : 'Disabled'} respect .gitignore in file picker`,
    )
  }
  if (
    (currentSettings?.copyFullResponse ?? false) !==
    (initialSettings?.copyFullResponse ?? false)
  ) {
    formattedChanges.push(
      `${(currentSettings?.copyFullResponse ?? false) ? 'Enabled' : 'Disabled'} always copy full response`,
    )
  }
  if (
    (currentSettings?.copyOnSelect ?? true) !==
    (initialSettings?.copyOnSelect ?? true)
  ) {
    formattedChanges.push(
      `${(currentSettings?.copyOnSelect ?? true) ? 'Enabled' : 'Disabled'} copy on select`,
    )
  }
  if (
    (currentSettings?.terminalProgressBarEnabled ?? true) !==
    (initialSettings?.terminalProgressBarEnabled ?? true)
  ) {
    formattedChanges.push(
      `${(currentSettings?.terminalProgressBarEnabled ?? true) ? 'Enabled' : 'Disabled'} terminal progress bar`,
    )
  }
  if (
    (currentSettings?.showStatusInTerminalTab ?? false) !==
    (initialSettings?.showStatusInTerminalTab ?? false)
  ) {
    formattedChanges.push(
      `${(currentSettings?.showStatusInTerminalTab ?? false) ? 'Enabled' : 'Disabled'} terminal tab status`,
    )
  }
  if (
    (currentSettings?.showTurnDuration ?? true) !==
    (initialSettings?.showTurnDuration ?? true)
  ) {
    formattedChanges.push(
      `${(currentSettings?.showTurnDuration ?? true) ? 'Enabled' : 'Disabled'} turn duration`,
    )
  }
  if (
    (currentSettings?.showInjectedContext ?? true) !==
    (initialSettings?.showInjectedContext ?? true)
  ) {
    formattedChanges.push(
      `${(currentSettings?.showInjectedContext ?? true) ? 'Enabled' : 'Disabled'} injected context`,
    )
  }
  if (
    currentSettings?.autoUpdatesChannel !== initialSettings?.autoUpdatesChannel
  ) {
    formattedChanges.push(
      `Set auto-update channel to ${chalk.bold(currentSettings?.autoUpdatesChannel ?? 'latest')}`,
    )
  }
  return formattedChanges
}

export function getConfigCloseResult(formattedChanges: string[]): {
  result: string
  options?: { display: 'system' }
} {
  if (formattedChanges.length > 0) {
    return { result: formattedChanges.join('\n') }
  }
  return { result: 'Config dialog dismissed', options: { display: 'system' } }
}

export type ConfigSettingChangeValue = boolean | string | null

export type ConfigSettingsBuilderParams = {
  settingsData: SettingsJson | undefined
  themeSetting: string
  mainLoopModel: ModelSetting
  verbose: boolean
  thinkingEnabled: boolean | undefined
  promptSuggestionEnabled: boolean
  mcpServersSummary: string
  autoUpdaterDisabledReason: AutoUpdaterDisabledReason | null
  showAutoInDefaultModePicker: boolean
  showDefaultViewPicker: boolean
  isConnectedToIde: boolean
  isSupportedTerminal: boolean
  shouldShowExternalIncludesToggle: boolean
  hasApprovedExternalIncludes: boolean
  onSettingChange: (id: string, value: ConfigSettingChangeValue) => void
}

export function buildConfigSettingsItems({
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
  isSupportedTerminal,
  shouldShowExternalIncludesToggle,
  hasApprovedExternalIncludes,
  onSettingChange,
}: ConfigSettingsBuilderParams): Setting[] {
  const autoCompactEnabled = settingsData?.autoCompactEnabled ?? true
  const autoCompactPercentage =
    settingsData?.autoCompactPercentage ?? DEFAULT_AUTO_COMPACT_PERCENTAGE
  const autoCompactBuffer =
    settingsData?.autoCompactBuffer ?? DEFAULT_AUTO_COMPACT_BUFFER

  const booleanSetting = (
    id: string,
    category: SettingCategory,
    label: string,
    value: boolean,
  ): Setting => ({
    id,
    category,
    label,
    value,
    type: 'boolean',
    onChange(next: boolean) {
      onSettingChange(id, next)
    },
  })

  const managedEnumSetting = (
    id: string,
    category: SettingCategory,
    label: string,
    value: string,
  ): Setting => ({
    id,
    category,
    label,
    value,
    type: 'managedEnum',
    onChange() {},
  })

  const enumSetting = (
    id: string,
    category: SettingCategory,
    label: string,
    value: string,
    options: string[],
  ): Setting => ({
    id,
    category,
    label,
    value,
    options,
    type: 'enum',
    onChange(next: string) {
      onSettingChange(id, next)
    },
  })

  return [
    booleanSetting(
      'autoCompactEnabled',
      'contextSession',
      'Auto-compact',
      autoCompactEnabled,
    ),
    managedEnumSetting(
      'autoCompactPercentage',
      'contextSession',
      'Auto-compact percentage',
      `${autoCompactPercentage}%`,
    ),
    managedEnumSetting(
      'autoCompactBuffer',
      'contextSession',
      'Auto-compact buffer',
      `${formatTokenCount(autoCompactBuffer)} tokens`,
    ),
    booleanSetting(
      'spinnerTipsEnabled',
      'general',
      'Show tips',
      settingsData?.spinnerTipsEnabled ?? true,
    ),
    booleanSetting(
      'prefersReducedMotion',
      'general',
      'Reduce motion',
      settingsData?.prefersReducedMotion ?? false,
    ),
    booleanSetting(
      'thinkingEnabled',
      'modelReasoning',
      'Thinking mode',
      thinkingEnabled ?? true,
    ),
    managedEnumSetting(
      'mcpServers',
      'integrations',
      'MCP servers',
      mcpServersSummary,
    ),
    // Fast mode has no global row here: it's a per-model toggle in
    // modelSettings.json, offered by /fast and the model picker.
    booleanSetting(
      'promptSuggestionEnabled',
      'inputFiles',
      'Prompt suggestions',
      promptSuggestionEnabled,
    ),
    booleanSetting(
      'destructiveCommandWarning',
      'permissionsSafety',
      'Destructive command warnings',
      settingsData?.destructiveCommandWarning ?? true,
    ),
    booleanSetting(
      'autoMode',
      'modelReasoning',
      'Auto mode',
      settingsData?.autoMode?.enabled ?? true,
    ),
    booleanSetting(
      'streamingToolExecution',
      'modelReasoning',
      'Streaming tool execution',
      settingsData?.streamingToolExecution ?? true,
    ),
    booleanSetting(
      'sessionMemory',
      'contextSession',
      'Session memory',
      settingsData?.sessionMemory ?? false,
    ),
    booleanSetting(
      'planModeInterviewPhase',
      'modelReasoning',
      'Plan mode interview',
      settingsData?.planModeInterviewPhase ?? false,
    ),
    booleanSetting(
      'verificationNudge',
      'modelReasoning',
      'Verification nudge',
      settingsData?.verificationNudge ?? true,
    ),
    booleanSetting(
      'contentReplacementState',
      'contextSession',
      'Tool result compression',
      settingsData?.contentReplacementState ?? false,
    ),
    booleanSetting(
      'crossProjectResume',
      'contextSession',
      'Cross-project resume',
      settingsData?.crossProjectResume ?? false,
    ),
    booleanSetting(
      'alwaysDebugLog',
      'advanced',
      'Always write debug logs',
      settingsData?.alwaysDebugLog ?? false,
    ),
    booleanSetting(
      'memoryUsageIndicator',
      'appearance',
      'Memory usage indicator',
      settingsData?.memoryUsageIndicator ?? false,
    ),
    booleanSetting(
      'shellSessionId',
      'advanced',
      'Shell session ID',
      settingsData?.shellSessionId ?? false,
    ),
    booleanSetting(
      'numericEffort',
      'modelReasoning',
      'Numeric effort values',
      settingsData?.numericEffort ?? false,
    ),
    booleanSetting(
      'mockRateLimits',
      'advanced',
      'Mock rate limit testing',
      settingsData?.mockRateLimits ?? false,
    ),
    booleanSetting(
      'errorLogSink',
      'advanced',
      'Error log sink',
      settingsData?.errorLogSink ?? false,
    ),
    booleanSetting(
      'speculationEnabled',
      'modelReasoning',
      'Speculative execution',
      settingsData?.speculationEnabled ?? false,
    ),
    booleanSetting(
      'fileCheckpointingEnabled',
      'permissionsSafety',
      'Rewind code (checkpoints)',
      settingsData?.fileCheckpointingEnabled ?? true,
    ),
    booleanSetting('verbose', 'general', 'Verbose output', verbose),
    booleanSetting(
      'terminalProgressBarEnabled',
      'appearance',
      'Terminal progress bar',
      settingsData?.terminalProgressBarEnabled ?? true,
    ),
    booleanSetting(
      'showStatusInTerminalTab',
      'appearance',
      'Show status in terminal tab',
      settingsData?.showStatusInTerminalTab ?? false,
    ),
    booleanSetting(
      'showTurnDuration',
      'appearance',
      'Show turn duration',
      settingsData?.showTurnDuration ?? true,
    ),
    booleanSetting(
      'showInjectedContext',
      'contextSession',
      'Show injected context',
      settingsData?.showInjectedContext ?? true,
    ),
    enumSetting(
      'defaultPermissionMode',
      'permissionsSafety',
      'Default permission mode',
      settingsData?.permissions?.defaultMode || 'default',
      getDefaultPermissionModeOptions(showAutoInDefaultModePicker),
    ),
    booleanSetting(
      'useAutoModeDuringPlan',
      'modelReasoning',
      'Use auto mode during plan',
      (settingsData as { useAutoModeDuringPlan?: boolean } | undefined)
        ?.useAutoModeDuringPlan ?? true,
    ),
    booleanSetting(
      'respectGitignore',
      'inputFiles',
      'Respect .gitignore in file picker',
      settingsData?.respectGitignore ?? true,
    ),
    booleanSetting(
      'copyFullResponse',
      'inputFiles',
      'Always copy full response (skip /copy picker)',
      settingsData?.copyFullResponse ?? false,
    ),
    booleanSetting(
      'copyOnSelect',
      'inputFiles',
      'Copy on select',
      settingsData?.copyOnSelect ?? true,
    ),
    // autoUpdates setting is hidden - use DISABLE_AUTOUPDATER env var to control
    autoUpdaterDisabledReason
      ? managedEnumSetting(
          'autoUpdatesChannel',
          'integrations',
          'Auto-update channel',
          'disabled',
        )
      : managedEnumSetting(
          'autoUpdatesChannel',
          'integrations',
          'Auto-update channel',
          settingsData?.autoUpdatesChannel ?? 'latest',
        ),
    {
      id: 'theme',
      category: 'appearance',
      label: 'Theme',
      value: themeSetting,
      type: 'managedEnum',
      onChange(next: string) {
        onSettingChange('theme', next)
      },
    },
    enumSetting(
      'notifChannel',
      'notifications',
      'Local notifications',
      settingsData?.preferredNotifChannel ?? 'auto',
      [
        'auto',
        'iterm2',
        'terminal_bell',
        'iterm2_with_bell',
        'kitty',
        'ghostty',
        'notifications_disabled',
      ],
    ),
    booleanSetting(
      'taskCompleteNotifEnabled',
      'notifications',
      'Push when idle',
      settingsData?.taskCompleteNotifEnabled ?? false,
    ),
    booleanSetting(
      'inputNeededNotifEnabled',
      'notifications',
      'Push when input needed',
      settingsData?.inputNeededNotifEnabled ?? false,
    ),
    booleanSetting(
      'agentPushNotifEnabled',
      'notifications',
      'Push when Claude decides',
      settingsData?.agentPushNotifEnabled ?? false,
    ),
    booleanSetting(
      'scheduledTasksEnabled',
      'notifications',
      'Scheduled tasks',
      settingsData?.scheduledTasksEnabled ?? true,
    ),
    booleanSetting(
      'coordinatorMode',
      'advanced',
      'Coordinator mode',
      settingsData?.coordinatorMode ?? false,
    ),
    booleanSetting(
      'assistantEnabled',
      'integrations',
      'Assistant session (webui)',
      settingsData?.assistant?.enabled ?? true,
    ),
    booleanSetting(
      'messageActionsEnabled',
      'integrations',
      'Message actions',
      settingsData?.messageActionsEnabled ?? true,
    ),
    booleanSetting(
      'backgroundTasksEnabled',
      'integrations',
      'Background tasks',
      settingsData?.backgroundTasksEnabled ?? true,
    ),
    booleanSetting(
      'unattendedRetry',
      'advanced',
      'Unattended retry',
      settingsData?.unattendedRetry ?? false,
    ),
    booleanSetting(
      'streamlinedOutput',
      'contextSession',
      'Streamlined output',
      settingsData?.streamlinedOutput ?? false,
    ),
    booleanSetting(
      'briefAttachmentUpload',
      'inputFiles',
      'Brief attachment upload',
      settingsData?.briefAttachmentUpload ?? false,
    ),
    ...(showDefaultViewPicker
      ? [
          enumSetting(
            'defaultView',
            'appearance',
            'What you see by default',
            // 'default' means the setting is unset — currently resolves to
            // transcript (main.tsx falls through when defaultView !== 'chat').
            // String() narrows the conditional-schema-spread union to string.
            settingsData?.defaultView === undefined
              ? 'default'
              : String(settingsData.defaultView),
            ['transcript', 'chat', 'default'],
          ),
        ]
      : []),
    enumSetting(
      'editorMode',
      'general',
      'Editor mode',
      settingsData?.editorMode ?? 'normal',
      ['normal', 'vim'],
    ),
    booleanSetting(
      'prStatusFooterEnabled',
      'integrations',
      'Show PR status footer',
      settingsData?.prStatusFooterEnabled ?? true,
    ),
    {
      id: 'model',
      category: 'modelReasoning',
      label: 'Model',
      value: mainLoopModel === null ? 'Default (recommended)' : mainLoopModel,
      type: 'managedEnum',
      onChange(next: string) {
        onSettingChange('model', next)
      },
    },
    ...(isConnectedToIde
      ? [
          enumSetting(
            'diffTool',
            'integrations',
            'Diff tool',
            settingsData?.diffTool ?? 'auto',
            ['terminal', 'auto'],
          ),
        ]
      : []),
    ...(!isSupportedTerminal
      ? [
          booleanSetting(
            'autoConnectIde',
            'integrations',
            'Auto-connect to IDE (external terminal)',
            settingsData?.autoConnectIde ?? false,
          ),
        ]
      : []),
    ...(isSupportedTerminal
      ? [
          booleanSetting(
            'autoInstallIdeExtension',
            'integrations',
            'Auto-install IDE extension',
            settingsData?.autoInstallIdeExtension ?? true,
          ),
        ]
      : []),
    ...(shouldShowExternalIncludesToggle
      ? [
          managedEnumSetting(
            'showExternalIncludesDialog',
            'inputFiles',
            'External CLAUDE.md includes',
            hasApprovedExternalIncludes ? 'true' : 'false',
          ),
        ]
      : []),
  ]
}

// Re-exported for Config.tsx's model picker submenu wiring.
export function getModelChangeMessage(
  value: string | null,
  displayString: string,
  billedAsExtraUsage: boolean,
): string {
  const valStr =
    displayString + (billedAsExtraUsage ? ' · Billed as extra usage' : '')
  return `Set model to ${chalk.bold(valStr)}`
}
