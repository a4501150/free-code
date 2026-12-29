import { getInitialSettings } from '../settings/settings.js'
import type {
  ProviderAuthConfig,
  ProviderCacheConfig,
  ProviderCacheType,
  ProviderCapabilities,
  ProviderConfig,
  ProviderModelConfig,
  ProviderType,
} from '../settings/types.js'
import {
  applyBedrockRegionPrefix,
  getBedrockRegionPrefix,
} from './bedrockInferenceProfiles.js'
import { stripContextSuffix } from './parseModelString.js'

const ALL_FALSE_CAPABILITIES: Required<ProviderCapabilities> = {
  eagerInputStreaming: false,
  clientRequestId: false,
  betasInBody: false,
  authManagedExternally: false,
  credentialRefresh: 'none',
  firstPartyFeatures: false,
  opaqueDeploymentIds: false,
  regionPrefixPropagation: false,
  enrichModelIdErrors: false,
  webSearch: false,
  customSyspromptPrefix: true,
  claudeAttribution: false,
  supportsOAuthProfile: false,
  supportsPolicyLimits: false,
  supportsSettingsSync: false,
  supportsTeamMemorySync: false,
  supportsBootstrap: false,
  preservesReasoningAcrossTurns: false,
}

// Fallback for provider configs that don't pin `cache.type`. Anthropic-wire
// providers take explicit cache_control breakpoints; OpenAI and Gemini cache
// prefixes server-side, so emitting breakpoints for them is dead weight.
const DEFAULT_CACHE_TYPE_BY_PROVIDER: Record<ProviderType, ProviderCacheType> =
  {
    anthropic: 'explicit-breakpoint',
    vertex: 'explicit-breakpoint',
    foundry: 'explicit-breakpoint',
    'bedrock-converse': 'explicit-breakpoint',
    'openai-chat-completions': 'automatic-prefix',
    'openai-responses': 'automatic-prefix',
    gemini: 'automatic-prefix',
    antigravity: 'automatic-prefix',
  }

const PROVIDER_CAPABILITY_DEFAULTS: Record<
  ProviderType,
  Required<ProviderCapabilities>
> = {
  anthropic: {
    eagerInputStreaming: true,
    clientRequestId: true,
    betasInBody: false,
    authManagedExternally: false,
    credentialRefresh: 'none',
    firstPartyFeatures: true,
    opaqueDeploymentIds: false,
    regionPrefixPropagation: false,
    enrichModelIdErrors: false,
    webSearch: true,
    customSyspromptPrefix: true,
    claudeAttribution: false,
    supportsOAuthProfile: true,
    supportsPolicyLimits: true,
    supportsSettingsSync: true,
    supportsTeamMemorySync: true,
    supportsBootstrap: true,
    preservesReasoningAcrossTurns: true,
  },
  'bedrock-converse': {
    ...ALL_FALSE_CAPABILITIES,
    authManagedExternally: true,
    credentialRefresh: 'aws',
    // Converse rejects Anthropic beta HTTP headers; the accepted ones travel
    // in additionalModelRequestFields.anthropic_beta instead.
    betasInBody: true,
    regionPrefixPropagation: true,
    enrichModelIdErrors: true,
    // Converse returns signed `reasoningContent` blocks that must be replayed
    // verbatim and in position once thinking is enabled.
    preservesReasoningAcrossTurns: true,
  },
  vertex: {
    ...ALL_FALSE_CAPABILITIES,
    authManagedExternally: true,
    credentialRefresh: 'gcp',
    webSearch: true,
    customSyspromptPrefix: false,
    // Vertex-Anthropic preserves signed thinking blocks across turns.
    preservesReasoningAcrossTurns: true,
  },
  foundry: {
    ...ALL_FALSE_CAPABILITIES,
    authManagedExternally: true,
    opaqueDeploymentIds: true,
    webSearch: true,
    // Foundry exposes Anthropic-compatible endpoints and preserves signed
    // thinking blocks across turns.
    preservesReasoningAcrossTurns: true,
  },
  'openai-chat-completions': {
    ...ALL_FALSE_CAPABILITIES,
    // An oauth-active provider's tokens come from the codex login and are
    // renewed with its refresh token on 401.
    credentialRefresh: 'codex',
    // Which field carries reasoning differs per endpoint, so the adapter
    // remembers whichever one the response used and echoes back into that
    // same one. Set this false for an endpoint that rejects unknown
    // assistant-message fields.
    preservesReasoningAcrossTurns: true,
  },
  'openai-responses': {
    ...ALL_FALSE_CAPABILITIES,
    // Same codex-login refresh path as chat-completions.
    credentialRefresh: 'codex',
    // The Codex adapter echoes opaque reasoning items (encrypted_content
    // carried on the block's `providerState`) in `input[]` each request.
    preservesReasoningAcrossTurns: true,
  },
  gemini: {
    ...ALL_FALSE_CAPABILITIES,
    authManagedExternally: true,
    credentialRefresh: 'gcp' as const,
    // Gemini 3 rejects multi-step function calling when a thought signature
    // is missing, so signatures must be replayed on the parts that carry them.
    preservesReasoningAcrossTurns: true,
  },
  antigravity: {
    ...ALL_FALSE_CAPABILITIES,
    authManagedExternally: true,
    credentialRefresh: 'none' as const,
    // cloudcode-pa rejects multi-step function calling when a thought
    // signature is missing (synthetic history carries the documented bypass
    // sentinel instead), so signatures must be replayed on the parts that
    // carry them.
    preservesReasoningAcrossTurns: true,
  },
}

export function isOfficialAnthropicBaseUrl(
  baseUrl: string | undefined,
): boolean {
  if (!baseUrl) return true // no baseUrl = official Anthropic API
  try {
    return new URL(baseUrl).host === 'api.anthropic.com'
  } catch {
    return false
  }
}

export function deriveCapabilities(
  config: ProviderConfig,
): Required<ProviderCapabilities> {
  const defaults = PROVIDER_CAPABILITY_DEFAULTS[config.type] ?? {
    ...ALL_FALSE_CAPABILITIES,
  }

  // Anthropic proxies (non-official baseUrl) lose first-party-only features
  let base = { ...defaults }
  if (
    config.type === 'anthropic' &&
    !isOfficialAnthropicBaseUrl(config.baseUrl)
  ) {
    base = {
      ...base,
      eagerInputStreaming: false,
      clientRequestId: false,
      firstPartyFeatures: false,
    }
  }

  // Claude Code attribution is opt-in except for Anthropic OAuth, where
  // the official client fingerprint is expected.
  if (config.type === 'anthropic' && config.auth?.active === 'oauth') {
    base.claudeAttribution = true
  }

  if (config.type === 'gemini' && config.auth?.active === 'apiKey') {
    base.authManagedExternally = false
    base.credentialRefresh = 'none'
  }

  if (config.capabilities) {
    for (const [key, value] of Object.entries(config.capabilities)) {
      if (value !== undefined) {
        ;(base as Record<string, unknown>)[key] = value
      }
    }
  }

  return base
}

export interface ResolvedProvider {
  providerName: string
  config: ProviderConfig
  model: ProviderModelConfig
}

export interface ConfiguredModel {
  providerName: string
  config: ProviderConfig
  model: ProviderModelConfig
}

let _instance: ProviderRegistry | null = null

export class ProviderRegistry {
  private readonly providers: Map<string, ProviderConfig>
  /** Qualified "providerName:modelId" (lowercased) → entry */
  private readonly qualifiedIndex: Map<
    string,
    { providerName: string; config: ProviderConfig; model: ProviderModelConfig }
  >
  private readonly capabilitiesCache: Map<
    string,
    Required<ProviderCapabilities>
  >
  private readonly providerNames: Set<string>

  /** Provider-qualified model from modelSettings.json (e.g. "anthropic:claude-opus-4-6") */
  private readonly _model: string | undefined
  /** Provider-qualified subagent model from modelSettings.json */
  private readonly _subagentModel: string | undefined
  /** Provider-qualified utility model for background calls from modelSettings.json */
  private readonly _utilityModel: string | undefined

  constructor(
    providers: Record<string, ProviderConfig>,
    opts?: {
      model?: string
      subagentModel?: string
      utilityModel?: string
    },
  ) {
    this.providers = new Map(Object.entries(providers))
    this.qualifiedIndex = new Map()
    this.capabilitiesCache = new Map()
    this.providerNames = new Set(
      [...this.providers.keys()].map(n => n.toLowerCase()),
    )
    this.buildIndex()

    // Model references in settings are part of the qualified-only contract:
    // fail at startup rather than silently resolving a bare id to whichever
    // provider registered it first.
    const requireQualified = (
      field: string,
      value: string | undefined,
    ): void => {
      if (!value) return
      const trimmed = value.trim()
      const colonIdx = trimmed.indexOf(':')
      const prefix =
        colonIdx > 0 ? trimmed.slice(0, colonIdx).toLowerCase() : null
      if (prefix === null || !this.providerNames.has(prefix)) {
        throw new Error(
          `modelSettings.json "${field}" must be provider-qualified ("provider:modelId"), got "${value}"` +
            (colonIdx > 0
              ? ` — unknown provider "${trimmed.slice(0, colonIdx)}"`
              : ''),
        )
      }
      const key = `${prefix}:${trimmed.slice(colonIdx + 1).toLowerCase()}`
      if (!this.qualifiedIndex.has(key)) {
        throw new Error(
          `modelSettings.json "${field}" references "${value}", but provider "${prefix}" does not declare that model`,
        )
      }
    }
    requireQualified('model', opts?.model)
    requireQualified('subagentModel', opts?.subagentModel)
    requireQualified('utilityModel', opts?.utilityModel)

    this._model = opts?.model
    this._subagentModel = opts?.subagentModel
    this._utilityModel = opts?.utilityModel
  }

  private buildIndex(): void {
    for (const [name, config] of this.providers) {
      const lowerName = name.toLowerCase()
      for (const model of config.models) {
        this.qualifiedIndex.set(`${lowerName}:${model.id.toLowerCase()}`, {
          providerName: name,
          config,
          model,
        })
      }
    }
  }

  getProviderNames(): Set<string> {
    return this.providerNames
  }

  getDefaultProviderName(): string | null {
    const first = this.providers.keys().next()
    if (first.done) return null
    return first.value
  }

  /**
   * Resolve a provider-qualified model string to its provider entry.
   * STRICT: model strings are always `provider:modelId` — a bare id must
   * NOT resolve (it would silently pick whichever provider happened to
   * register the id first), and a qualified string naming a model its
   * provider doesn't declare must NOT fall through to a different provider
   * that owns the same bare id. Callers surface the null (user-input paths
   * throw with suggestions via parseUserSpecifiedModel). Matching is
   * case-insensitive on both parts.
   */
  getProviderForModel(qualifiedModel: string): ResolvedProvider | null {
    const trimmed = qualifiedModel.trim()
    const colonIdx = trimmed.indexOf(':')
    if (colonIdx <= 0) return null // bare: provider-qualified strings only
    const providerName = trimmed.slice(0, colonIdx).toLowerCase()
    if (!this.providerNames.has(providerName)) return null
    const key = `${providerName}:${trimmed.slice(colonIdx + 1).toLowerCase()}`
    const entry = this.qualifiedIndex.get(key)
    if (!entry) return null
    return {
      providerName: entry.providerName,
      config: entry.config,
      model: entry.model,
    }
  }

  getProvider(name: string): ProviderConfig | undefined {
    return this.providers.get(name)
  }

  getAllProviders(): Map<string, ProviderConfig> {
    return new Map(this.providers)
  }

  getAllModels(): ConfiguredModel[] {
    const result: ConfiguredModel[] = []
    for (const [name, config] of this.providers) {
      for (const model of config.models) {
        result.push({ providerName: name, config, model })
      }
    }
    return result
  }

  hasModels(): boolean {
    return this.qualifiedIndex.size > 0
  }

  getFirstModel(): ConfiguredModel | null {
    for (const [providerName, config] of this.providers) {
      const model = config.models[0]
      if (model) return { providerName, config, model }
    }
    return null
  }

  hasProviders(): boolean {
    return this.providers.size > 0
  }

  getProviderCacheType(model: string): ProviderCacheType {
    const provider = this.getProviderForModel(model)
    if (provider?.config.cache?.type) return provider.config.cache.type
    // Default by wire format. Emitting explicit markers for a provider whose
    // adapter discards them is wasted work, and claiming 'none' for one that
    // caches automatically would misreport its usage.
    return provider?.config.type
      ? DEFAULT_CACHE_TYPE_BY_PROVIDER[provider.config.type]
      : 'explicit-breakpoint'
  }

  /**
   * Idle-expiry tiers (minutes, ascending) the provider documents for its
   * prompt cache, used by cache-break attribution. Explicit override via
   * provider config `cache.idleTtlMinutes`. Default: Anthropic's [5, 60]
   * wherever the explicit-breakpoint cache model implies the Anthropic
   * cache service; empty elsewhere so attribution says "expiry is
   * provider-dependent" rather than inventing a TTL.
   */
  getProviderCacheIdleTtlMinutes(model: string): number[] {
    const provider = this.getProviderForModel(model)
    const declared = provider?.config.cache?.idleTtlMinutes
    if (declared) return [...declared].sort((a, b) => a - b)
    return this.getProviderCacheType(model) === 'explicit-breakpoint'
      ? [5, 60]
      : []
  }

  getProviderType(model: string): ProviderType | null {
    const provider = this.getProviderForModel(model)
    return provider?.config.type ?? null
  }

  /**
   * Resolve a model string — qualified ('taskforce:glm-5-3') or bare
   * ('claude-opus-5-5', as backends echo in message envelopes) — to the
   * minting BACKEND identity: the provider ENTRY that serves it. The entry,
   * not the credential, is the unit of "a backend": a single gateway can
   * authenticate every route with one shared token while fronting different
   * upstreams (one proxy here serves GLM and real Free Code under the same
   * token), so credential equality proves nothing about signature validity.
   * The model id is irrelevant within an entry (verified live: opus-signed
   * thinking is accepted by sonnet). Returns null for strings no configured
   * model claims.
   */
  resolveModelBackend(model: string): {
    providerName: string
    modelId: string
  } | null {
    const entry = this.getProviderForModel(model)
    if (!entry) return null
    return {
      providerName: entry.providerName.toLowerCase(),
      modelId: entry.model.id.toLowerCase(),
    }
  }

  /**
   * Whether the default provider's cache service honors an explicit `ttl`
   * on cache_control breakpoints. Automatic-prefix providers strip the
   * markers entirely, so asking for 1h there is dead weight.
   */
  supports1hCacheTTL(): boolean {
    const def = this.getDefaultProvider()
    if (!def) return false
    return (
      DEFAULT_CACHE_TYPE_BY_PROVIDER[def.config.type] === 'explicit-breakpoint'
    )
  }

  getProviderAuth(model: string): ProviderAuthConfig | undefined {
    const provider = this.getProviderForModel(model)
    return provider?.config.auth
  }

  getModelEffortLevels(model: string): string[] | undefined {
    const provider = this.getProviderForModel(model)
    return provider?.model.effortLevels
  }

  getModelDefaultEffort(model: string): string | undefined {
    const provider = this.getProviderForModel(model)
    return provider?.model.defaultEffort
  }

  getModelSelectedEffort(model: string): string | undefined {
    const provider = this.getProviderForModel(model)
    return provider?.model.selectedEffort
  }

  /** When no model is given, falls back to the default provider's capabilities. */
  getCapabilities(model?: string): Required<ProviderCapabilities> {
    const resolved = model
      ? this.getProviderForModel(model)
      : (() => {
          const def = this.getDefaultProvider()
          return def
            ? { providerName: def.name, config: def.config, model: undefined }
            : null
        })()

    if (!resolved) return { ...ALL_FALSE_CAPABILITIES }

    const cached = this.capabilitiesCache.get(resolved.providerName)
    if (cached) return { ...cached }

    const caps = deriveCapabilities(resolved.config)
    this.capabilitiesCache.set(resolved.providerName, caps)
    return { ...caps }
  }

  getCapability<K extends keyof Required<ProviderCapabilities>>(
    model: string,
    cap: K,
  ): Required<ProviderCapabilities>[K] {
    return this.getCapabilities(model)[cap]
  }

  resolveFirstPartyCapability(
    model: string | undefined,
    cap:
      | 'supportsOAuthProfile'
      | 'supportsPolicyLimits'
      | 'supportsSettingsSync'
      | 'supportsTeamMemorySync'
      | 'supportsBootstrap',
  ): boolean {
    const caps = this.getCapabilities(model)
    const specific = caps[cap]
    if (specific !== undefined && specific !== null) return !!specific
    return !!caps.firstPartyFeatures
  }

  /** Undefined when unset — caller falls back to hardcoded logic. */
  getModelFlag(
    model: string,
    flag: keyof ProviderModelConfig,
  ): boolean | undefined {
    const resolved = this.getProviderForModel(model)
    if (!resolved) return undefined
    const value = resolved.model[flag]
    return typeof value === 'boolean' ? value : undefined
  }

  /** True if the provider speaks the Anthropic Messages API wire format (official or proxy). */
  isAnthropicType(model: string): boolean {
    const provider = this.getProviderForModel(model)
    if (!provider) return false
    return provider.config.type === 'anthropic'
  }

  /**
   * Whether requests should carry Claude Code attribution (the billing
   * header and sysprompt identity prefix). Off unless the Anthropic provider
   * uses OAuth or opts in via `capabilities.claudeAttribution`.
   */
  isClaudeAttributionEnabled(model: string): boolean {
    return (
      this.isAnthropicType(model) &&
      this.getCapability(model, 'claudeAttribution')
    )
  }

  /** The first provider doubles as "the default provider". */
  getDefaultProvider(): { name: string; config: ProviderConfig } | null {
    const first = this.providers.entries().next()
    if (first.done) return null
    return { name: first.value[0], config: first.value[1] }
  }

  getConfiguredModel(): string | undefined {
    return this._model
  }

  getConfiguredSubagentModel(): string | undefined {
    return this._subagentModel
  }

  getConfiguredUtilityModel(): string | undefined {
    return this._utilityModel
  }

  /** Applies a Bedrock parent's region prefix to child models lacking one; other providers unchanged. */
  propagateModelPrefix(parentModel: string, childModel: string): string {
    if (!this.getCapability(parentModel, 'regionPrefixPropagation')) {
      return childModel
    }
    const parentPrefix = getBedrockRegionPrefix(parentModel)
    if (!parentPrefix) return childModel
    if (getBedrockRegionPrefix(childModel)) return childModel
    return applyBedrockRegionPrefix(childModel, parentPrefix)
  }
}

// Built only from `settings.providers` (freecode.json); no providers
// configured means an empty registry, not a fallback.
export function getProviderRegistry(): ProviderRegistry {
  if (!_instance) {
    const settings = getInitialSettings()
    const settingsObj = settings as Record<string, unknown>

    const readStr = (key: string): string | undefined =>
      typeof settingsObj[key] === 'string'
        ? stripContextSuffix(settingsObj[key] as string)
        : undefined

    _instance = new ProviderRegistry(
      (settings.providers ?? {}) as Record<string, ProviderConfig>,
      {
        model: readStr('model'),
        subagentModel: readStr('subagentModel'),
        utilityModel: readStr('utilityModel'),
      },
    )
  }
  return _instance
}

export function initProviderRegistry(
  providers: Record<string, ProviderConfig>,
  opts?: {
    model?: string
    subagentModel?: string
    utilityModel?: string
  },
): ProviderRegistry {
  _instance = new ProviderRegistry(providers, opts)
  return _instance
}

export function resetProviderRegistry(): void {
  _instance = null
}
