import capitalize from 'lodash-es/capitalize.js'
import * as React from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useExitOnCtrlCDWithKeybindings } from 'src/hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../../../ink.js'
import { useKeybindings } from '../../../keybindings/useKeybinding.js'
import type { EffortLevel } from '../../../utils/effort.js'
import type { ModelSetting } from '../../../utils/model/model.js'
import {
  getGroupedModelOptions,
  type ModelOptionGroup,
} from '../../../utils/model/modelOptions.js'
import { ConfigurableShortcutHint } from '../../ConfigurableShortcutHint.js'
import { Select } from '../../CustomSelect/index.js'
import { Byline } from '../../design-system/Byline.js'
import { KeyboardShortcutHint } from '../../design-system/KeyboardShortcutHint.js'
import { Pane } from '../../design-system/Pane.js'
import { Tab, Tabs, useTabHeaderFocus } from '../../design-system/Tabs.js'
import { effortLevelToSymbol } from '../../EffortIndicator.js'
import {
  applyModelSelection,
  buildGroupSelectOptions,
  cycleEffortLevel,
  getActiveProvider,
  getDefaultEffortLevelForOption,
  getFastModeNoticeKind,
  getFastModePrefForOption,
  getFocusedModelName,
  getFocusedModelState,
  getInitialFocusValue,
  getInitialTabIndex,
  getSessionModelDisplayName,
  getTabChangeTarget,
  getVisibleOptionCounts,
  NO_PREFERENCE,
  type SelectOption,
} from './modelPickerModel.js'

export type Props = {
  initial: string | null
  sessionModel?: ModelSetting
  onSelect: (model: string | null, effort: EffortLevel | undefined) => void
  onCancel?: () => void
  isStandaloneCommand?: boolean
  showFastModeNotice?: boolean
  /** Overrides the dim header line below "Select model". */
  headerText?: string
  /**
   * When true, skip writing per-model selectedEffort to provider config on
   * selection. Used by the assistant installer wizard where the model choice
   * is project-scoped (written to the assistant's .freecode/freecode.json via
   * install.ts) and should not leak to the user's global ~/.freecode/freecode.json.
   */
  skipSettingsWrite?: boolean
  /** Whether fast mode is currently ON (the host's AppState.fastMode). */
  isFastMode: boolean
}

export function ModelPicker({
  initial,
  sessionModel,
  onSelect,
  onCancel,
  isStandaloneCommand,
  showFastModeNotice,
  headerText,
  skipSettingsWrite,
  isFastMode,
}: Props): React.ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings()
  const maxVisible = 10

  const initialValue = initial === null ? NO_PREFERENCE : initial

  const [hasToggledEffort, setHasToggledEffort] = useState(false)
  const [effort, setEffort] = useState<EffortLevel | undefined>(() =>
    getDefaultEffortLevelForOption(initialValue),
  )
  const [hasToggledFastMode, setHasToggledFastMode] = useState(false)
  const [fastModeOn, setFastModeOn] = useState(() =>
    getFastModePrefForOption(initialValue),
  )

  const groups = useMemo(() => getGroupedModelOptions(isFastMode), [isFastMode])

  // Build per-group select options (with NO_PREFERENCE sentinel for null values)
  const groupSelectOptions = useMemo(
    () => buildGroupSelectOptions({ groups, initial, initialValue }),
    [groups, initial, initialValue],
  )

  const initialTabIndex = useMemo(
    () => getInitialTabIndex(groupSelectOptions, initialValue),
    [groupSelectOptions, initialValue],
  )

  const [activeTabIndex, setActiveTabIndex] = useState(initialTabIndex)
  const hasMultipleGroups = groups.length > 1

  // Track focused value — use a single state since only one tab's Select is active
  const [focusedValue, setFocusedValue] = useState<string | undefined>(
    initialValue,
  )

  const focusedModelName = useMemo(
    () => getFocusedModelName(groupSelectOptions, focusedValue),
    [groupSelectOptions, focusedValue],
  )

  const {
    focusedSupportsEffort,
    focusedEffortLevels,
    focusedDefaultEffort,
    focusedSupportsFastMode,
    displayEffort,
  } = getFocusedModelState({ focusedValue, effort })

  const handleFocus = useCallback(
    (value: string) => {
      setFocusedValue(value)
      if (!hasToggledEffort) {
        setEffort(getDefaultEffortLevelForOption(value))
      }
      if (!hasToggledFastMode) {
        setFastModeOn(getFastModePrefForOption(value))
      }
    },
    [hasToggledEffort, hasToggledFastMode],
  )

  const handleToggleFastMode = useCallback(() => {
    if (!focusedSupportsFastMode) return
    setFastModeOn(prev => !prev)
    setHasToggledFastMode(true)
  }, [focusedSupportsFastMode])

  const handleCycleEffort = useCallback(
    (direction: 'left' | 'right') => {
      if (!focusedSupportsEffort) return
      setEffort(prev =>
        cycleEffortLevel(
          prev ?? focusedDefaultEffort,
          direction,
          focusedEffortLevels,
        ),
      )
      setHasToggledEffort(true)
    },
    [focusedSupportsEffort, focusedEffortLevels, focusedDefaultEffort],
  )

  // Effort cycling keybindings — only active when Select has focus (not tab header)
  useKeybindings(
    {
      'modelPicker:decreaseEffort': () => handleCycleEffort('left'),
      'modelPicker:increaseEffort': () => handleCycleEffort('right'),
      'modelPicker:toggleFastMode': handleToggleFastMode,
    },
    { context: 'ModelPicker' },
  )

  function handleSelect(value: string): void {
    applyModelSelection({
      value,
      hasToggledEffort,
      effort,
      hasToggledFastMode,
      fastModeOn,
      skipSettingsWrite,
      onSelect,
    })
  }

  const handleTabChange = useCallback(
    (tabId: string) => {
      const target = getTabChangeTarget(groups, groupSelectOptions, tabId)
      if (target) {
        setActiveTabIndex(target.activeTabIndex)
        if (target.firstOptionValue !== undefined) {
          const firstOptionValue = target.firstOptionValue
          setFocusedValue(firstOptionValue)
          if (!hasToggledEffort) {
            setEffort(getDefaultEffortLevelForOption(firstOptionValue))
          }
          if (!hasToggledFastMode) {
            setFastModeOn(getFastModePrefForOption(firstOptionValue))
          }
        }
      }
    },
    [groups, groupSelectOptions, hasToggledEffort, hasToggledFastMode],
  )

  const effortIndicator = (
    <Box marginBottom={1} flexDirection="column">
      {focusedSupportsEffort ? (
        <Text dimColor>
          <EffortLevelIndicator effort={displayEffort} />{' '}
          {capitalize(displayEffort)} effort
          {displayEffort === focusedDefaultEffort ? ` (default)` : ``}{' '}
          <Text color="subtle">← → to adjust</Text>
        </Text>
      ) : (
        <Text color="subtle">
          <EffortLevelIndicator effort={undefined} /> Effort not supported
          {focusedModelName ? ` for ${focusedModelName}` : ''}
        </Text>
      )}
    </Box>
  )

  const fastModeIndicator = (
    <Box marginBottom={1}>
      {focusedSupportsFastMode ? (
        <Text dimColor>
          Fast mode{' '}
          <Text color={fastModeOn ? 'fastMode' : undefined} bold={fastModeOn}>
            {fastModeOn ? 'ON' : 'OFF'}
          </Text>{' '}
          <Text color="subtle">f to toggle</Text>
        </Text>
      ) : (
        <Text color="subtle">
          Fast mode not supported
          {focusedModelName ? ` for ${focusedModelName}` : ''}
        </Text>
      )}
    </Box>
  )

  const fastModeNoticeKind = getFastModeNoticeKind(showFastModeNotice)
  const fastModeNotice =
    fastModeNoticeKind === 'explicit' ? (
      <Box marginBottom={1}>
        <Text dimColor>
          Fast mode is <Text bold>ON</Text> and available with supported models
          only (/fast). Fast mode follows each model&apos;s own setting.
        </Text>
      </Box>
    ) : fastModeNoticeKind === 'available' ? (
      <Box marginBottom={1}>
        <Text dimColor>
          Use <Text bold>/fast</Text> to turn on Fast mode (supported models
          only).
        </Text>
      </Box>
    ) : null

  const footer = isStandaloneCommand ? (
    <Text dimColor italic>
      {exitState.pending ? (
        <>Press {exitState.keyName} again to exit</>
      ) : (
        <Byline>
          <KeyboardShortcutHint shortcut="Enter" action="confirm" />
          <ConfigurableShortcutHint
            action="select:cancel"
            context="Select"
            description="exit"
          />
        </Byline>
      )}
    </Text>
  ) : null

  const content = (
    <Box flexDirection="column">
      <Box flexDirection="column">
        <Box marginBottom={1} flexDirection="column">
          <Text color="remember" bold>
            Select model
          </Text>
          <Text dimColor>
            {headerText ??
              'Switch between models. Applies to this session and future sessions. For other/previous model names, specify with --model.'}
          </Text>
          {sessionModel && (
            <Text dimColor>
              Currently using {getSessionModelDisplayName(sessionModel)} for
              this session (set by plan mode). Selecting a model will undo this.
            </Text>
          )}
        </Box>

        {hasMultipleGroups ? (
          <TabbedModelList
            groups={groups}
            groupSelectOptions={groupSelectOptions}
            activeTabIndex={activeTabIndex}
            initialValue={initialValue}
            maxVisible={maxVisible}
            onSelect={handleSelect}
            onFocus={handleFocus}
            onCancel={onCancel ?? (() => {})}
            onTabChange={handleTabChange}
          />
        ) : (
          <SingleModelList
            options={groupSelectOptions[0] ?? []}
            initialValue={initialValue}
            maxVisible={maxVisible}
            onSelect={handleSelect}
            onFocus={handleFocus}
            onCancel={onCancel ?? (() => {})}
          />
        )}

        {effortIndicator}
        {fastModeIndicator}
        {fastModeNotice}
      </Box>

      {footer}
    </Box>
  )

  if (!isStandaloneCommand) {
    return content
  }

  return <Pane color="permission">{content}</Pane>
}

function SingleModelList({
  options,
  initialValue,
  maxVisible,
  onSelect,
  onFocus,
  onCancel,
}: {
  options: SelectOption[]
  initialValue: string
  maxVisible: number
  onSelect: (value: string) => void
  onFocus: (value: string) => void
  onCancel: () => void
}): React.ReactNode {
  const initialFocusValue = getInitialFocusValue(options, initialValue)
  const { visibleCount, hiddenCount } = getVisibleOptionCounts(
    options,
    maxVisible,
  )

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="column">
        <Select
          defaultValue={initialValue}
          defaultFocusValue={initialFocusValue}
          options={options}
          onChange={onSelect}
          onFocus={onFocus}
          onCancel={onCancel}
          visibleOptionCount={visibleCount}
        />
      </Box>
      {hiddenCount > 0 && (
        <Box paddingLeft={3}>
          <Text dimColor>and {hiddenCount} more…</Text>
        </Box>
      )}
    </Box>
  )
}

function TabbedModelList({
  groups,
  groupSelectOptions,
  activeTabIndex,
  initialValue,
  maxVisible,
  onSelect,
  onFocus,
  onCancel,
  onTabChange,
}: {
  groups: ModelOptionGroup[]
  groupSelectOptions: SelectOption[][]
  activeTabIndex: number
  initialValue: string
  maxVisible: number
  onSelect: (value: string) => void
  onFocus: (value: string) => void
  onCancel: () => void
  onTabChange: (tabId: string) => void
}): React.ReactNode {
  const activeProvider = getActiveProvider(groups, activeTabIndex)

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Tabs
        selectedTab={activeProvider}
        onTabChange={onTabChange}
        color="permission"
      >
        {groups.map((group, i) => (
          <Tab key={group.provider} title={group.provider} id={group.provider}>
            <ProviderTabContent
              options={groupSelectOptions[i] ?? []}
              initialValue={initialValue}
              maxVisible={maxVisible}
              onSelect={onSelect}
              onFocus={onFocus}
              onCancel={onCancel}
            />
          </Tab>
        ))}
      </Tabs>
    </Box>
  )
}

function ProviderTabContent({
  options,
  initialValue,
  maxVisible,
  onSelect,
  onFocus,
  onCancel,
}: {
  options: SelectOption[]
  initialValue: string
  maxVisible: number
  onSelect: (value: string) => void
  onFocus: (value: string) => void
  onCancel: () => void
}): React.ReactNode {
  const { headerFocused, focusHeader } = useTabHeaderFocus()

  // When the tab header is focused the Select is disabled, so its cancel
  // keybinding won't fire. Handle Escape here so it still dismisses the panel.
  useKeybindings(
    { 'select:cancel': () => onCancel() },
    { context: 'Select', isActive: headerFocused },
  )

  const initialFocusValue = getInitialFocusValue(options, initialValue)
  const { visibleCount, hiddenCount } = getVisibleOptionCounts(
    options,
    maxVisible,
  )

  return (
    <Box flexDirection="column">
      <Select
        defaultValue={initialValue}
        defaultFocusValue={initialFocusValue}
        options={options}
        onChange={onSelect}
        onFocus={onFocus}
        onCancel={onCancel}
        visibleOptionCount={visibleCount}
        isDisabled={headerFocused}
        onUpFromFirstItem={focusHeader}
      />
      {hiddenCount > 0 && (
        <Box paddingLeft={3}>
          <Text dimColor>and {hiddenCount} more…</Text>
        </Box>
      )}
    </Box>
  )
}

function EffortLevelIndicator({
  effort,
}: {
  effort?: EffortLevel
}): React.ReactNode {
  return (
    <Text color={effort ? 'claude' : 'subtle'}>
      {effortLevelToSymbol(effort ?? 'low')}
    </Text>
  )
}
