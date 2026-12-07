import capitalize from 'lodash-es/capitalize.js'
import * as React from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useExitOnCtrlCDWithKeybindings } from 'src/hooks/useExitOnCtrlCDWithKeybindings.js'
import {
  isFastModeAvailable,
  isFastModeCooldown,
  isFastModeSupportedByModel,
  isFastModeUserEnabledForModel,
} from 'src/utils/fastMode.js'
import { Box, Text } from '../../../ink.js'
import { useKeybindings } from '../../../keybindings/useKeybinding.js'
import {
  convertEffortValueToLevel,
  type EffortLevel,
  getDefaultEffortForModel,
  getModelEffortLevels,
  modelSupportsEffort,
  toPersistableEffort,
} from '../../../utils/effort.js'
import {
  getDefaultMainLoopModel,
  type ModelSetting,
  modelDisplayString,
  parseUserSpecifiedModel,
} from '../../../utils/model/model.js'
import {
  getGroupedModelOptions,
  type ModelOptionGroup,
} from '../../../utils/model/modelOptions.js'
import { updateProviderModelConfig } from '../../../utils/settings/modelSettings.js'
import {
  getProviderRegistry,
  resetProviderRegistry,
} from '../../../utils/model/providerRegistry.js'
import { parseModelString } from '../../../utils/model/parseModelString.js'
import { ConfigurableShortcutHint } from '../../ConfigurableShortcutHint.js'
import { Select } from '../../CustomSelect/index.js'
import { Byline } from '../../design-system/Byline.js'
import { KeyboardShortcutHint } from '../../design-system/KeyboardShortcutHint.js'
import { Pane } from '../../design-system/Pane.js'
import { Tab, Tabs, useTabHeaderFocus } from '../../design-system/Tabs.js'
import { effortLevelToSymbol } from '../../EffortIndicator.js'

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

const NO_PREFERENCE = '__NO_PREFERENCE__'

type SelectOption = {
  value: string
  label: string
  description: string
  descriptionForModel?: string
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
  const groupSelectOptions = useMemo(() => {
    // The initial value belongs under the tab of the provider that serves
    // it; unresolvable models fall back to the first group.
    const ownerProvider =
      initial !== null
        ? getProviderRegistry()
            .getProviderForModel(initialValue)
            ?.providerName.toLowerCase()
        : undefined
    return groups.map(group => {
      let opts = group.options.map(opt => ({
        ...opt,
        value: opt.value === null ? NO_PREFERENCE : (opt.value as string),
      }))

      if (
        initial !== null &&
        !opts.some(opt => opt.value === initialValue) &&
        (ownerProvider
          ? group.provider.toLowerCase() === ownerProvider
          : group === groups[0])
      ) {
        const allOpts = groups.flatMap(g =>
          g.options.map(o => (o.value === null ? NO_PREFERENCE : o.value)),
        )
        if (!allOpts.includes(initialValue)) {
          opts = [
            ...opts,
            {
              value: initialValue,
              label: modelDisplayString(initial),
              description: 'Current model',
            },
          ]
        }
      }

      return opts
    })
  }, [groups, initial, initialValue])

  const initialTabIndex = useMemo(() => {
    for (let i = 0; i < groupSelectOptions.length; i++) {
      if (groupSelectOptions[i]!.some(o => o.value === initialValue)) {
        return i
      }
    }
    return 0
  }, [groupSelectOptions, initialValue])

  const [activeTabIndex, setActiveTabIndex] = useState(initialTabIndex)
  const hasMultipleGroups = groups.length > 1

  // Track focused value — use a single state since only one tab's Select is active
  const [focusedValue, setFocusedValue] = useState<string | undefined>(
    initialValue,
  )

  const focusedModelName = useMemo(() => {
    for (const opts of groupSelectOptions) {
      const found = opts.find(opt => opt.value === focusedValue)
      if (found) return found.label
    }
    return undefined
  }, [groupSelectOptions, focusedValue])

  const focusedModel = resolveOptionModel(focusedValue)
  const focusedSupportsEffort = focusedModel
    ? modelSupportsEffort(focusedModel)
    : false
  const focusedEffortLevels = focusedModel
    ? getModelEffortLevels(focusedModel)
    : ['low', 'medium', 'high']
  const focusedDefaultEffort = getDefaultEffortLevelForOption(focusedValue)
  const focusedSupportsFastMode = focusedModel
    ? isFastModeSupportedByModel(focusedModel)
    : false
  // Clamp display when effort is not in the focused model's supported levels
  const displayEffort =
    effort && !focusedEffortLevels.includes(effort)
      ? (focusedEffortLevels[focusedEffortLevels.length - 1] as EffortLevel)
      : effort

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
    // Persist selectedEffort per-model in provider config when the user
    // explicitly toggled effort in the picker. No global effortLevel write —
    // effort is now strictly per-model.
    if (!skipSettingsWrite && hasToggledEffort && value !== NO_PREFERENCE) {
      const resolvedModel = resolveOptionModel(value)
      if (resolvedModel && modelSupportsEffort(resolvedModel)) {
        const registry = getProviderRegistry()
        const providerNames = registry.getProviderNames()
        const defaultProvider = registry.getDefaultProviderName() ?? ''
        const parsed = parseModelString(value, providerNames, defaultProvider)
        const effortToWrite = toPersistableEffort(effort)
        updateProviderModelConfig(parsed.provider, parsed.modelId, {
          selectedEffort: effortToWrite,
        })
        resetProviderRegistry()
      }
    }

    // Persist the per-model fast-mode toggle when the user flipped it in the
    // picker. Written before onSelect so the host re-reads the fresh entry.
    if (!skipSettingsWrite && hasToggledFastMode && value !== NO_PREFERENCE) {
      const toggledModel = resolveOptionModel(value)
      if (toggledModel && isFastModeSupportedByModel(toggledModel)) {
        const registry = getProviderRegistry()
        const parsed = parseModelString(
          value,
          registry.getProviderNames(),
          registry.getDefaultProviderName() ?? '',
        )
        updateProviderModelConfig(parsed.provider, parsed.modelId, {
          fastModeEnabled: fastModeOn ? true : undefined,
        })
        resetProviderRegistry()
      }
    }

    const selectedModel = resolveOptionModel(value)
    const selectedEffort =
      hasToggledEffort && selectedModel && modelSupportsEffort(selectedModel)
        ? effort
        : undefined
    if (value === NO_PREFERENCE) {
      onSelect(null, selectedEffort)
      return
    }
    onSelect(value, selectedEffort)
  }

  const handleTabChange = useCallback(
    (tabId: string) => {
      const idx = groups.findIndex(g => g.provider === tabId)
      if (idx !== -1) {
        setActiveTabIndex(idx)
        const firstOpt = groupSelectOptions[idx]?.[0]
        if (firstOpt) {
          setFocusedValue(firstOpt.value)
          if (!hasToggledEffort) {
            setEffort(getDefaultEffortLevelForOption(firstOpt.value))
          }
          if (!hasToggledFastMode) {
            setFastModeOn(getFastModePrefForOption(firstOpt.value))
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

  const fastModeNotice = showFastModeNotice ? (
    <Box marginBottom={1}>
      <Text dimColor>
        Fast mode is <Text bold>ON</Text> and available with supported models
        only (/fast). Fast mode follows each model&apos;s own setting.
      </Text>
    </Box>
  ) : isFastModeAvailable() && !isFastModeCooldown() ? (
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
              Currently using {modelDisplayString(sessionModel)} for this
              session (set by plan mode). Selecting a model will undo this.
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
  const initialFocusValue = options.some(o => o.value === initialValue)
    ? initialValue
    : (options[0]?.value ?? undefined)
  const visibleCount = Math.min(maxVisible, options.length)
  const hiddenCount = Math.max(0, options.length - visibleCount)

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
  const activeProvider = groups[activeTabIndex]?.provider ?? groups[0]!.provider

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

  const initialFocusValue = options.some(o => o.value === initialValue)
    ? initialValue
    : (options[0]?.value ?? undefined)
  const visibleCount = Math.min(maxVisible, options.length)
  const hiddenCount = Math.max(0, options.length - visibleCount)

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

function resolveOptionModel(value?: string): string | undefined {
  if (!value) return undefined
  return value === NO_PREFERENCE
    ? getDefaultMainLoopModel()
    : parseUserSpecifiedModel(value)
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

function cycleEffortLevel(
  current: EffortLevel,
  direction: 'left' | 'right',
  levels: string[],
): EffortLevel {
  const idx = levels.indexOf(current)
  // If the current level isn't in the model's configured levels, start from
  // the closest match (last level for too-high, first for too-low).
  const currentIndex = idx !== -1 ? idx : Math.max(0, levels.length - 2)
  if (direction === 'right') {
    return levels[(currentIndex + 1) % levels.length]! as EffortLevel
  } else {
    return levels[
      (currentIndex - 1 + levels.length) % levels.length
    ]! as EffortLevel
  }
}

function getFastModePrefForOption(value?: string): boolean {
  const resolved = resolveOptionModel(value)
  return resolved ? isFastModeUserEnabledForModel(resolved) : false
}

function getDefaultEffortLevelForOption(value?: string): EffortLevel {
  const resolved = resolveOptionModel(value) ?? getDefaultMainLoopModel()
  // Check selectedEffort from provider config first (user's persisted preference)
  const selectedEffort = getProviderRegistry().getModelSelectedEffort(resolved)
  if (selectedEffort !== undefined) {
    return convertEffortValueToLevel(selectedEffort as EffortLevel)
  }
  const defaultValue = getDefaultEffortForModel(resolved)
  return defaultValue !== undefined
    ? convertEffortValueToLevel(defaultValue)
    : 'high'
}
