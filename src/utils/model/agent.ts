import { getModel } from './model.js'
import type { AgentModelRole, ModelName } from './modelTypes.js'
import { getProviderRegistry } from './providerRegistry.js'
import { qualifyModel } from './parseModelString.js'
import {
  parseModelStringFromRegistry,
  stripProviderPrefix,
} from './parseModelStringWithRegistry.js'

/**
 * Resolve the model for an agent role (defaults to subagentModel).
 *
 * For Bedrock, if the parent model uses a cross-region inference prefix (e.g., "eu.", "us."),
 * that prefix is inherited by subagents. This ensures subagents use the same region as the
 * parent, which is necessary when IAM permissions are scoped to specific cross-region
 * inference profiles.
 */
export function resolveAgentModel(
  role: AgentModelRole | undefined,
  parentModel: string,
): ModelName {
  const effectiveRole = role ?? 'subagentModel'
  const resolved = getModel(effectiveRole)
  if (resolved === undefined) {
    throw new Error(`Agent model role "${effectiveRole}" is not configured.`)
  }
  if (resolved === parentModel) return resolved
  const registry = getProviderRegistry()
  const parsed = parseModelStringFromRegistry(resolved)
  const prefixed = registry.propagateModelPrefix(
    stripProviderPrefix(parentModel),
    parsed.modelId,
  )
  if (prefixed === parsed.modelId) return resolved
  return qualifyModel(parsed.provider, prefixed)
}
