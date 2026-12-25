import memoize from 'lodash-es/memoize.js'
import { getIsNonInteractiveSession } from '../bootstrap/state.js'
import {
  BODY_ONLY_BETAS,
  CLAUDE_CODE_20250219_BETA_HEADER,
  CONTEXT_MANAGEMENT_BETA_HEADER,
  INTERLEAVED_THINKING_BETA_HEADER,
  REDACT_THINKING_BETA_HEADER,
} from '../constants/betas.js'
import { OAUTH_BETA_HEADER } from '../constants/oauth.js'
import { isClaudeAISubscriber } from './auth.js'
import { isEnvTruthy } from './envUtils.js'

import { getProviderRegistry } from './model/providerRegistry.js'
import { getInitialSettings } from './settings/settings.js'
import { modelSupportsAdaptiveThinking } from './thinking.js'

export function modelSupportsISP(model: string): boolean {
  const configured = getProviderRegistry().getModelFlag(
    model,
    'interleavedThinking',
  )
  return configured ?? false
}

export function modelSupportsContextManagement(model: string): boolean {
  const configured = getProviderRegistry().getModelFlag(
    model,
    'serverContextManagement',
  )
  return configured ?? false
}

/**
 * Check if experimental betas should be included.
 * These are betas that are only available on firstParty provider
 * and may not be supported by proxies or other providers.
 */
export function shouldIncludeFirstPartyOnlyBetas(model?: string): boolean {
  const registry = getProviderRegistry()
  const providerType = model
    ? registry.getProviderType(model)
    : (registry.getDefaultProvider()?.config.type ?? null)
  return (
    (providerType === 'anthropic' || providerType === 'foundry') &&
    getInitialSettings().experimentalBetasEnabled !== false
  )
}

export const getAllModelBetas = memoize((model: string): string[] => {
  const betaHeaders = []
  const providerType = getProviderRegistry().getProviderType(model)
  const includeFirstPartyOnlyBetas = shouldIncludeFirstPartyOnlyBetas(model)

  if (
    modelSupportsISP(model) &&
    getProviderRegistry().isClaudeAttributionEnabled(model)
  ) {
    betaHeaders.push(CLAUDE_CODE_20250219_BETA_HEADER)
  }
  // oauth-2025-04-20 is a first-party Anthropic OAuth signal: Vertex and
  // Bedrock authenticate with GCP/AWS credentials and the reference client
  // never sends it there (same Anthropic-type gate as metadata and identity
  // headers).
  if (isClaudeAISubscriber() && providerType === 'anthropic') {
    betaHeaders.push(OAUTH_BETA_HEADER)
  }
  // The interleaved-thinking beta is only needed for manual (enabled)
  // thinking on models without adaptive thinking; adaptive thinking
  // interleaves automatically.
  const usesManualThinking =
    !modelSupportsAdaptiveThinking(model) ||
    getInitialSettings().adaptiveThinkingEnabled === false
  if (
    !isEnvTruthy(process.env.DISABLE_INTERLEAVED_THINKING) &&
    modelSupportsISP(model) &&
    usesManualThinking
  ) {
    betaHeaders.push(INTERLEAVED_THINKING_BETA_HEADER)
  }

  // Skip the API-side thinking summarizer — the summary is only used
  // for ctrl+o display, which interactive users rarely open. The API returns
  // redacted_thinking blocks instead; AssistantRedactedThinkingMessage already
  // renders those as a stub. SDK / print-mode keep summaries because callers
  // may iterate over thinking content. Users can opt back in via freecode.json
  // showThinkingSummaries.
  if (
    includeFirstPartyOnlyBetas &&
    modelSupportsISP(model) &&
    !getIsNonInteractiveSession() &&
    getInitialSettings().showThinkingSummaries !== true
  ) {
    betaHeaders.push(REDACT_THINKING_BETA_HEADER)
  }

  const thinkingPreservationEnabled = modelSupportsContextManagement(model)

  if (shouldIncludeFirstPartyOnlyBetas(model) && thinkingPreservationEnabled) {
    betaHeaders.push(CONTEXT_MANAGEMENT_BETA_HEADER)
  }

  // Explicit user opt-in beta headers, honored regardless of model.
  const extra = getInitialSettings().extraBetaHeaders
  if (Array.isArray(extra)) {
    betaHeaders.push(...extra.filter(h => typeof h === 'string' && h.trim()))
  }
  return betaHeaders
})

export const getModelBetas = memoize((model: string): string[] => {
  const modelBetas = getAllModelBetas(model)
  if (getProviderRegistry().getCapability(model, 'betasInBody')) {
    return modelBetas.filter(b => !BODY_ONLY_BETAS.has(b))
  }
  return modelBetas
})

export const getBodyBetas = memoize((model: string): string[] => {
  const modelBetas = getAllModelBetas(model)
  return modelBetas.filter(b => BODY_ONLY_BETAS.has(b))
})

/** @deprecated Use getBodyBetas instead */
export const getBedrockExtraBodyParamsBetas = getBodyBetas

/**
 * Beta set for a model request.
 *
 * @param options.isAgenticQuery - When true, ensures the beta headers needed
 *   for agentic queries are present.
 */
export function getMergedBetas(
  model: string,
  options?: { isAgenticQuery?: boolean },
): string[] {
  const baseBetas = [...getModelBetas(model)]

  if (
    options?.isAgenticQuery &&
    modelSupportsISP(model) &&
    getProviderRegistry().isClaudeAttributionEnabled(model)
  ) {
    if (!baseBetas.includes(CLAUDE_CODE_20250219_BETA_HEADER)) {
      baseBetas.push(CLAUDE_CODE_20250219_BETA_HEADER)
    }
  }

  return baseBetas
}

export function clearBetasCaches(): void {
  getAllModelBetas.cache?.clear?.()
  getModelBetas.cache?.clear?.()
  getBedrockExtraBodyParamsBetas.cache?.clear?.()
}
