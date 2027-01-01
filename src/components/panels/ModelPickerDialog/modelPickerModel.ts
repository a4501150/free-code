import {
  isFastModeAvailable,
  isFastModeCooldown,
  isFastModeSupportedByModel,
  isFastModeUserEnabledForModel,
} from '../../../utils/fastMode.js'
import {
  convertEffortValueToLevel,
  type EffortLevel,
  getDefaultEffortForModel,
  getModelEffortLevels,
  modelSupportsEffort,
  toPersistableEffort,
} from '../../../utils/effort.js'
import {
  getModelOrNull,
  type ModelSetting,
  modelDisplayString,
  parseUserSpecifiedModel,
} from '../../../utils/model/model.js'
import type { ModelOptionGroup } from '../../../utils/model/modelOptions.js'
import { parseModelString } from '../../../utils/model/parseModelString.js'
import {
  getProviderRegistry,
  resetProviderRegistry,
} from '../../../utils/model/providerRegistry.js'
import { updateProviderModelConfig } from '../../../utils/settings/modelSettings.js'

export type SelectOption = {
  value: string
  label: string
  description: string
  descriptionForModel?: string
}

export function resolveOptionModel(value?: string): string | undefined {
  if (!value) return undefined
  return parseUserSpecifiedModel(value)
}

/**
 * Resolve the picker's initial selection to a configured model string.
 * Returns '' when no models are configured.
 */
export function getInitialModelValue(initial: string | null): string {
  const resolved = resolveOptionModel(initial ?? undefined)
  if (resolved) return resolved
  return getProviderRegistry().hasModels()
    ? (getModelOrNull('model') ?? '')
    : ''
}

export function cycleEffortLevel(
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

export function getFastModePrefForOption(value?: string): boolean {
  const resolved = resolveOptionModel(value)
  return resolved ? isFastModeUserEnabledForModel(resolved) : false
}

export function getDefaultEffortLevelForOption(value?: string): EffortLevel {
  const resolved =
    resolveOptionModel(value) ??
    (getProviderRegistry().hasModels() ? getModelOrNull('model') : undefined)
  if (!resolved) return 'high'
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

export function buildGroupSelectOptions({
  groups,
  initialValue,
}: {
  groups: ModelOptionGroup[]
  initialValue: string
}): SelectOption[][] {
  const allOpts = groups.flatMap(g => g.options.map(o => o.value))
  const needsCustomEntry =
    initialValue !== '' && !allOpts.includes(initialValue)
  // The initial value belongs under the tab of the provider that serves
  // it; unresolvable models fall back to the first group.
  const ownerProvider = needsCustomEntry
    ? getProviderRegistry()
        .getProviderForModel(initialValue)
        ?.providerName.toLowerCase()
    : undefined
  return groups.map(group => {
    if (!needsCustomEntry) return group.options
    const isOwner = ownerProvider
      ? group.provider.toLowerCase() === ownerProvider
      : group === groups[0]
    if (!isOwner) return group.options
    return [
      ...group.options,
      {
        value: initialValue,
        label: modelDisplayString(initialValue),
        description: 'Current model',
      },
    ]
  })
}

export function getInitialTabIndex(
  groupSelectOptions: SelectOption[][],
  initialValue: string,
): number {
  for (let i = 0; i < groupSelectOptions.length; i++) {
    if (groupSelectOptions[i]!.some(o => o.value === initialValue)) {
      return i
    }
  }
  return 0
}

export function getFocusedModelName(
  groupSelectOptions: SelectOption[][],
  focusedValue: string | undefined,
): string | undefined {
  for (const opts of groupSelectOptions) {
    const found = opts.find(opt => opt.value === focusedValue)
    if (found) return found.label
  }
  return undefined
}

export type FocusedModelState = {
  focusedModel: string | undefined
  focusedSupportsEffort: boolean
  focusedEffortLevels: string[]
  focusedDefaultEffort: EffortLevel
  focusedSupportsFastMode: boolean
  displayEffort: EffortLevel | undefined
}

export function getFocusedModelState({
  focusedValue,
  effort,
}: {
  focusedValue: string | undefined
  effort: EffortLevel | undefined
}): FocusedModelState {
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
  // Fall back to the focused model's own default, and clamp if the value is
  // not in its supported levels.
  const effectiveEffort = effort ?? focusedDefaultEffort
  const displayEffort = focusedEffortLevels.includes(effectiveEffort)
    ? effectiveEffort
    : (focusedEffortLevels[focusedEffortLevels.length - 1] as EffortLevel)
  return {
    focusedModel,
    focusedSupportsEffort,
    focusedEffortLevels,
    focusedDefaultEffort,
    focusedSupportsFastMode,
    displayEffort,
  }
}

export function getFastModeNoticeKind(
  showFastModeNotice: boolean | undefined,
): 'explicit' | 'available' | 'none' {
  if (showFastModeNotice) return 'explicit'
  return isFastModeAvailable() && !isFastModeCooldown() ? 'available' : 'none'
}

export function applyModelSelection({
  value,
  hasToggledEffort,
  effort,
  hasToggledFastMode,
  fastModeOn,
  skipSettingsWrite,
  onSelect,
}: {
  value: string
  hasToggledEffort: boolean
  effort: EffortLevel | undefined
  hasToggledFastMode: boolean
  fastModeOn: boolean
  skipSettingsWrite: boolean | undefined
  onSelect: (model: string, effort: EffortLevel | undefined) => void
}): void {
  // Persist selectedEffort per-model in provider config when the user
  // explicitly toggled effort in the picker. No global effortLevel write —
  // effort is now strictly per-model.
  if (!skipSettingsWrite && hasToggledEffort) {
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
  if (!skipSettingsWrite && hasToggledFastMode) {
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
  onSelect(value, selectedEffort)
}

export function getTabChangeTarget(
  groups: ModelOptionGroup[],
  groupSelectOptions: SelectOption[][],
  tabId: string,
): { activeTabIndex: number; firstOptionValue?: string } | null {
  const idx = groups.findIndex(g => g.provider === tabId)
  if (idx === -1) return null
  return {
    activeTabIndex: idx,
    firstOptionValue: groupSelectOptions[idx]?.[0]?.value,
  }
}

export function getActiveProvider(
  groups: ModelOptionGroup[],
  activeTabIndex: number,
): string {
  return groups[activeTabIndex]?.provider ?? groups[0]!.provider
}

export function getInitialFocusValue(
  options: SelectOption[],
  initialValue: string,
): string | undefined {
  return options.some(o => o.value === initialValue)
    ? initialValue
    : (options[0]?.value ?? undefined)
}

export function getVisibleOptionCounts(
  options: SelectOption[],
  maxVisible: number,
): { visibleCount: number; hiddenCount: number } {
  const visibleCount = Math.min(maxVisible, options.length)
  return {
    visibleCount,
    hiddenCount: Math.max(0, options.length - visibleCount),
  }
}

export function getSessionModelDisplayName(
  sessionModel: ModelSetting | undefined,
): string | undefined {
  return sessionModel ? modelDisplayString(sessionModel) : undefined
}
