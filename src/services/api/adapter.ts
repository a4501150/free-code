/**
 * The provider a request resolves to: its configured name and config.
 * Adapters receive this instead of a bare {@link ProviderConfig} so they
 * never re-derive a provider from the (bare) wire model ID. Produced by
 * `resolveProviderForModel`, which refuses to guess.
 */
export interface ResolvedProviderTarget {
  providerName: string
  config: ProviderConfig
  model?: ProviderModelConfig
}

const NO_ADDITIONAL_HEADERS: Readonly<Record<string, string>> = {}

/** Per-model extra HTTP headers (empty when the model declares none). */
export function getAdditionalHeaders(
  provider: ResolvedProviderTarget | undefined,
): Readonly<Record<string, string>> {
  return provider?.model?.additionalHeaders ?? NO_ADDITIONAL_HEADERS
}

/**
 * Provider adapter interface.
 *
 * Each adapter owns its provider's wire format end-to-end: request
 * construction, HTTP transport, SSE/EventStream parsing, and domain event
 * emission. The main loop ({@link claude.ts}) consumes only
 * {@link DomainStreamEvent} and {@link DomainTransportError}.
 *
 * Adapters implement two transport methods:
 *
 * - `createStream(...)` — streaming requests, returns a
 *   {@link DomainStreamingResponse} whose `.stream` yields
 *   {@link DomainStreamEvent}s following the lifecycle contract below.
 *
 * - `createMessage(...)` — non-streaming requests, returns a
 *   {@link DomainMessageResponse} directly.
 *
 * Stream lifecycle contract:
 *
 * 1. Every successful stream starts with exactly one `message_start`.
 * 2. Content blocks follow `content_block_start` → N × `content_block_delta`
 *    → `content_block_stop`.
 * 3. After all blocks: `message_delta` (usage + stop_reason) → `message_stop`.
 * 4. Fatal errors before `message_start` throw `DomainTransportError`.
 * 5. Fatal errors after streaming started throw `DomainTransportError`
 *    (adapters close any open blocks before throwing).
 *
 * Reasoning blocks:
 *
 * Adapters MAY emit synthetic unsigned `reasoning` blocks (empty signature)
 * for UI visibility. Correctness is enforced on OUTBOUND:
 * `stripForeignReasoningBlocks` removes non-round-trippable blocks before
 * each API call.
 *
 * Provider-specific continuation data lives under `providerState` on
 * domain blocks, never as top-level fields.
 */
import type {
  ProviderConfig,
  ProviderModelConfig,
  ProviderType,
} from '../../utils/settings/types.js'
import type { NormalizedApiError } from '../../utils/normalizedError.js'
import type { RequestFeatureIntent } from './adapters/anthropicFeatures.js'
import type {
  DomainMessageRequest,
  DomainMessageResponse,
  DomainStreamingResponse,
} from './domain-transport.js'

/**
 * Minimal message param type for token counting.
 * Compatible with both Anthropic SDK types and domain types.
 */
export type TokenCountMessageParam = {
  role: 'user' | 'assistant'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  content: string | Array<{ type: string; [key: string]: any }>
}

/**
 * Minimal tool definition type for token counting.
 * Compatible with both Anthropic SDK types and domain types.
 */
export type TokenCountToolParam = {
  name?: string | null
  description?: string | null
  input_schema?: Record<string, unknown>
  [key: string]: unknown
}

/**
 * Pre-flight token breakdown. `outputTokens` is 0 for pre-request estimates;
 * it exists for symmetry with {@link NormalizedUsage} (some providers have
 * mechanisms that return both numbers).
 */
export interface TokenBreakdown {
  inputTokens: number
  outputTokens: number
  reasoningTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export type NormalizeErrorFn = (
  raw: unknown,
  providerType: ProviderType,
) => NormalizedApiError

// Shared token-counting constants for Anthropic-shaped adapters.
// API constraint: max_tokens must be greater than thinking.budget_tokens.
export const TOKEN_COUNT_THINKING_BUDGET = 1024
export const TOKEN_COUNT_MAX_TOKENS = 2048

export function hasThinkingBlocks(
  messages: readonly TokenCountMessageParam[],
): boolean {
  for (const message of messages) {
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (
          typeof block === 'object' &&
          block !== null &&
          'type' in block &&
          (block.type === 'thinking' || block.type === 'redacted_thinking')
        ) {
          return true
        }
      }
    }
  }
  return false
}

/** HTTP statuses that mean the count endpoint is not implemented/available. */
export const TOKEN_COUNT_UNSUPPORTED_STATUSES = new Set([404, 405, 501])

/**
 * Resolve the token-count URL: an explicit `tokenCountEndpoint` wins.
 * Absolute URLs pass through; relative paths join onto the provider baseUrl.
 */
export function resolveTokenCountUrl(
  baseUrl: string | undefined,
  configuredEndpoint: string | undefined,
  defaultUrl: string,
): string | undefined {
  if (configuredEndpoint) {
    if (/^https?:\/\//i.test(configuredEndpoint)) return configuredEndpoint
    if (!baseUrl) return configuredEndpoint
    return `${baseUrl.replace(/\/$/, '')}/${configuredEndpoint.replace(/^\//, '')}`
  }
  return defaultUrl || undefined
}

export interface ProviderAdapter {
  readonly providerType: ProviderType

  // ── Domain transport methods ────────────────────────────────────

  /**
   * Create a streaming request that produces domain events directly.
   *
   * The returned {@link DomainStreamingResponse} owns all underlying
   * resources (sockets, streams, timers). The caller MUST call `.release()`
   * when done, even on error paths.
   *
   * Errors during stream creation throw {@link DomainTransportError}.
   * Errors during streaming throw {@link DomainTransportError}.
   */
  createStream(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
    /**
     * Called for every raw response chunk received from the provider, even
     * when it produces no domain stream event (opaque `reasoning_details`,
     * usage-only chunks, keepalives). Lets the caller's idle watchdog treat
     * wire activity as liveness.
     */
    onActivity?: () => void,
  ): Promise<DomainStreamingResponse>

  /**
   * Create a non-streaming request that returns the complete response.
   *
   * Errors throw {@link DomainTransportError}.
   */
  createMessage(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
  ): Promise<DomainMessageResponse>

  // ── Token counting ─────────────────────────────────────────────

  /**
   * Pre-flight token count.
   *
   * Implementations:
   *   - Anthropic / Vertex / Foundry: `/v1/messages/count_tokens`.
   *   - OpenAI / Codex: `/responses/input_tokens`.
   *   - Gemini / Antigravity: native `:countTokens` endpoint.
   *   - Bedrock: `CountTokensCommand`.
   * A configured `tokenCountEndpoint` overrides the URL where the transport
   * is HTTP-based.
   *
   * Return `null` only when the endpoint is definitively unavailable
   * (404/405/501 or nothing to call). Transient failures should throw so
   * the caller can cool down instead of negative-caching the endpoint.
   * Callers fall back to the calibrated universal estimator.
   */
  countTokens(
    messages: TokenCountMessageParam[],
    tools: TokenCountToolParam[],
    model: string,
    options?: { system?: string; betas?: string[]; endpoint?: string },
  ): Promise<TokenBreakdown | null>

  // ── Error normalization ────────────────────────────────────────

  /**
   * Normalize a provider-native error into {@link NormalizedApiError}.
   *
   * The `raw` argument carries one of two shapes depending on where in the
   * pipeline the error surfaced:
   *
   * - HTTP error: `{ status: number, body: string, headers?: Headers }`.
   * - Mid-stream error: `{ mid_stream: true, cause: unknown, ... }`.
   */
  normalizeError: NormalizeErrorFn

  // ── Request feature derivation (optional) ───────────────────────

  /**
   * Mutate a domain request with provider-specific wire features derived
   * from the provider-neutral intent (beta headers, body beta lists, sticky
   * feature latches). Anthropic-wire adapters implement this; adapters whose
   * wire has no such vocabulary leave it undefined.
   */
  applyRequestFeatures?(
    request: DomainMessageRequest,
    model: string,
    intent: RequestFeatureIntent,
  ): void

  /**
   * Report the request-shape fields this provider's cache lookup is
   * sensitive to, for prompt-cache break attribution. Empty/undefined for
   * providers whose cache is keyed on message bytes alone.
   */
  describeCacheRelevantFeatures?(
    model: string,
    intent: RequestFeatureIntent,
  ): Record<string, string> | undefined
}

export type { RequestFeatureIntent } from './adapters/anthropicFeatures.js'
