// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import { getProviderRegistry } from './model/providerRegistry.js'
import { getInitialSettings } from './settings/settings.js'

export const MODEL_CONTEXT_WINDOW_DEFAULT = 200_000

export const COMPACT_MAX_OUTPUT_TOKENS = 20_000

// Fallback inside getModelMaxOutputTokens when the provider registry has no
// per-model info.
export const MAX_OUTPUT_TOKENS_DEFAULT = 32_000

/**
 * Check if 1M context is disabled via the context1mEnabled setting.
 * Used by C4E admins to disable 1M context for HIPAA compliance.
 */
export function is1mContextDisabled(): boolean {
  return getInitialSettings().context1mEnabled === false
}

export function modelSupports1M(model: string): boolean {
  if (is1mContextDisabled()) {
    return false
  }
  const resolved = getProviderRegistry().getProviderForModel(model)
  if (resolved?.model.contextWindow !== undefined) {
    return resolved.model.contextWindow >= 1_000_000
  }
  return false
}

export function getContextWindowForModel(model: string): number {
  // Per-model contextWindow from freecode.json takes priority
  const resolved = getProviderRegistry().getProviderForModel(model)
  if (resolved?.model.contextWindow && resolved.model.contextWindow > 0) {
    if (
      is1mContextDisabled() &&
      resolved.model.contextWindow > MODEL_CONTEXT_WINDOW_DEFAULT
    ) {
      return MODEL_CONTEXT_WINDOW_DEFAULT
    }
    return resolved.model.contextWindow
  }

  return MODEL_CONTEXT_WINDOW_DEFAULT
}

export type ContextUsageTokens = {
  input_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

/** Context tokens consumed by the last API response (cache included, output excluded). */
export function getContextTokensFromUsage(usage: ContextUsageTokens): number {
  return (
    usage.input_tokens +
    usage.cache_creation_input_tokens +
    usage.cache_read_input_tokens
  )
}

/**
 * Calculate context window usage percentage from token usage data.
 * Returns used and remaining percentages, or null values if no usage data.
 */
export function calculateContextPercentages(
  currentUsage: ContextUsageTokens | null,
  contextWindowSize: number,
): { used: number | null; remaining: number | null } {
  if (!currentUsage) {
    return { used: null, remaining: null }
  }

  const totalInputTokens = getContextTokensFromUsage(currentUsage)
  const usedPercentage = Math.round(
    (totalInputTokens / contextWindowSize) * 100,
  )
  const clampedUsed = Math.min(100, Math.max(0, usedPercentage))

  return {
    used: clampedUsed,
    remaining: 100 - clampedUsed,
  }
}

/**
 * Returns the `max_tokens` value to send to the API for this model.
 * Resolution order:
 *   1. providers block models[].maxOutputTokens in modelSettings.json
 *   2. Model capability table (clamped to MAX_OUTPUT_TOKENS_DEFAULT)
 *   3. MAX_OUTPUT_TOKENS_DEFAULT fallback
 */
export function getModelMaxOutputTokens(model: string): number {
  const resolved = getProviderRegistry().getProviderForModel(model)
  if (resolved?.model.maxOutputTokens && resolved.model.maxOutputTokens > 0) {
    return resolved.model.maxOutputTokens
  }
  return MAX_OUTPUT_TOKENS_DEFAULT
}

export function getMaxThinkingTokensForModel(model: string): number {
  return getModelMaxOutputTokens(model) - 1
}

/**
 * Provider conversation turn cap from
 * `providers.<name>.models[].maxAgentTurn` in modelSettings.json.
 * Undefined when unset or unusable — a cap below 2 leaves no room for the
 * compaction request that must run before the limit.
 */
export function getModelMaxAgentTurn(model: string): number | undefined {
  const resolved = getProviderRegistry().getProviderForModel(model)
  const value = resolved?.model.maxAgentTurn
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 2) {
    return undefined
  }
  return value
}
