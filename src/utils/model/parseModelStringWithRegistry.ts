// Single cut point for the parseModelString ↔ providerRegistry cycle: the pure
// parser stays free of any registry dependency.

import { parseModelString, type ParsedModelString } from './parseModelString.js'
import { getProviderRegistry } from './providerRegistry.js'

export function parseModelStringFromRegistry(input: string): ParsedModelString {
  const registry = getProviderRegistry()
  return parseModelString(
    input,
    registry.getProviderNames(),
    registry.getDefaultProviderName() ?? '',
  )
}

export function stripProviderPrefix(model: string): string {
  const parsed = parseModelStringFromRegistry(model)
  return parsed.modelId
}
