import { AsyncLocalStorage } from 'node:async_hooks'
import { getMainLoopModelOverride } from '../../bootstrap/state.js'
import { getInitialSettings } from '../settings/settings.js'
import { getProviderRegistry } from './providerRegistry.js'
import type {
  ModelName,
  ModelRole,
  ModelSetting,
  RequiredModelRole,
} from './modelTypes.js'
import {
  normalizeModelSettingString,
  qualifyModel,
} from './parseModelString.js'
import { parseModelStringFromRegistry } from './parseModelStringWithRegistry.js'

export type {
  ModelName,
  ModelRole,
  ModelSetting,
  RequiredModelRole,
} from './modelTypes.js'

const ROLE_FALLBACKS: Record<ModelRole, ModelRole | null> = {
  model: null,
  utilityModel: 'model',
  subagentModel: 'model',
  advisorModel: null,
}

function readRoleSetting(
  role: ModelRole,
  settings = getInitialSettings() as Record<string, unknown>,
): string | undefined {
  const override = getMainLoopModelOverride()
  const raw =
    role === 'model'
      ? override !== undefined && override !== null
        ? override
        : settings.model
      : settings[role]
  return normalizeModelSettingString(raw)
}

function resolveRoleSetting(role: ModelRole): string | undefined {
  const settings = getInitialSettings() as Record<string, unknown>
  let current: ModelRole | null = role
  while (current) {
    const value = readRoleSetting(current, settings)
    if (value !== undefined) return value
    current = ROLE_FALLBACKS[current]
  }
  return undefined
}

function resolveParsedModel(role: ModelRole): ModelName | undefined {
  const raw = resolveRoleSetting(role)
  if (raw === undefined) {
    if (role === 'advisorModel') return undefined
    const fallback = ROLE_FALLBACKS[role]
    throw new Error(
      `No model configured: set "${role}" in modelSettings.json` +
        (fallback ? ` (fallback "${fallback}" is also unset)` : '') +
        '. Use a provider-qualified model such as "anthropic:claude-sonnet-4-6".',
    )
  }
  return parseUserSpecifiedModel(raw)
}

/** Raw current setting for a model role (override-aware for "model"). */
export function getModelSetting(role: ModelRole): string | undefined {
  return readRoleSetting(role)
}

/**
 * Resolve a model role from modelSettings.json.
 *
 * Required roles throw when neither the role nor its fallback is configured;
 * the advisor role returns undefined when unconfigured (disabled).
 */
export function getModel(role: RequiredModelRole): ModelName
export function getModel(role: 'advisorModel'): ModelName | undefined
export function getModel(role: ModelRole): ModelName | undefined
export function getModel(role: ModelRole): ModelName | undefined {
  return resolveParsedModel(role)
}

/** Non-throwing variant for display/optional paths; unset role returns undefined. */
export function getModelOrNull(role: ModelRole): ModelName | undefined {
  const raw = resolveRoleSetting(role)
  if (raw === undefined) return undefined
  return parseUserSpecifiedModel(raw)
}

export function getUtilityModel(): ModelName {
  return getModel('utilityModel')
}

// Subagent capability scope: tools whose isEnabled() consults
// getMainLoopModel() must evaluate against the model that will actually run
// them, not the session's main loop model. runAgent opens this scope around
// the subagent tool-capability re-filter; nested agents naturally replace the
// store with their own model.
const mainLoopModelScope = new AsyncLocalStorage<ModelSetting>()

export function runWithMainLoopModelScope<T>(
  model: ModelSetting,
  fn: () => T,
): T {
  return mainLoopModelScope.run(model, fn)
}

export function getMainLoopModel(): ModelName {
  const scoped = mainLoopModelScope.getStore()
  if (scoped !== undefined && scoped !== null) {
    return parseUserSpecifiedModel(scoped)
  }
  return getModel('model')
}

/**
 * Returns a fully-qualified model name for use in this session.
 *
 * Declared models qualify with the provider that serves them, whether the
 * input was qualified or a bare ID resolved through the canonical index.
 * No default-provider fallback: an explicit but unregistered prefix is
 * preserved so request-time resolution fails loudly on exactly what was
 * asked for, and a bare unresolvable ID throws here.
 */
export function parseUserSpecifiedModel(modelInput: string): ModelName {
  const registry = getProviderRegistry()
  const trimmed = modelInput.trim()
  const colonIdx = trimmed.indexOf(':')
  const prefix = colonIdx > 0 ? trimmed.slice(0, colonIdx).toLowerCase() : null

  if (prefix === null || !registry.getProviderNames().has(prefix)) {
    // Bare or unknown-provider strings never resolve: a bare id would
    // silently pick whichever provider registered that model id first,
    // and an unknown prefix names nothing. Suggest the qualified forms
    // that actually exist.
    const owners = registry
      .getAllModels()
      .filter(({ model }) => model.id.toLowerCase() === trimmed.toLowerCase())
      .map(({ providerName, model }) => `${providerName}:${model.id}`)
    throw new Error(
      (colonIdx > 0
        ? `Unknown provider "${trimmed.slice(0, colonIdx)}". `
        : '') +
        `Model strings must be provider-qualified ("provider:modelId"), got "${modelInput}".` +
        (owners.length
          ? ` Did you mean: ${owners.join(', ')}?`
          : ` No configured provider declares this model id — add it to a provider's "models" list in modelSettings.json.`),
    )
  }

  const resolved = registry.getProviderForModel(trimmed)
  if (resolved) {
    return qualifyModel(resolved.providerName, resolved.model.id)
  }
  // Known provider, undeclared model: keep the qualified form; request-time
  // resolution reports the mismatch (validateModel may also probe).
  return qualifyModel(prefix, trimmed.slice(colonIdx + 1))
}

export function normalizeModelStringForAPI(model: string): string {
  return parseModelStringFromRegistry(model).modelId
}
