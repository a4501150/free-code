import { getProviderRegistry } from './providerRegistry.js'
import {
  getDefaultMainLoopModel,
  parseUserSpecifiedModel,
} from './modelResolution.js'
import type { ModelName, ModelSetting } from './modelTypes.js'

export function getPublicModelDisplayName(model: ModelName): string | null {
  const registry = getProviderRegistry()
  const resolved = registry.getProviderForModel(model)
  if (resolved?.model.label) return resolved.model.label
  return null
}

export function renderModelName(model: ModelName): string {
  const publicName = getPublicModelDisplayName(model)
  if (publicName) {
    return publicName
  }
  return model
}

/** Safe author name for public display (e.g., in git commit trailers). */
export function getPublicModelName(model: ModelName): string {
  const publicName = getPublicModelDisplayName(model)
  if (publicName) {
    return publicName
  }
  return `Free Code (${model})`
}

export function getClaudeAiUserDefaultModelDescription(
  _fastMode = false,
): string {
  const model = getDefaultMainLoopModel()
  const displayName = getPublicModelDisplayName(model)
  return displayName ?? renderModelName(model)
}

export function renderModelSetting(setting: string): string {
  return renderModelName(setting)
}

export function renderDefaultModelSetting(setting: string): string {
  return renderModelName(parseUserSpecifiedModel(setting))
}

export function modelDisplayString(model: ModelSetting): string {
  if (model === null) {
    return `Default (${getClaudeAiUserDefaultModelDescription()})`
  }
  const resolvedModel = parseUserSpecifiedModel(model)
  return model === resolvedModel ? resolvedModel : `${model} (${resolvedModel})`
}
