/**
 * Anthropic-native adapter.
 *
 * The only adapter that uses `@anthropic-ai/sdk`. All SDK-specific
 * helpers (error wrapping, stream conversion) are private to this file.
 *
 * For streaming, uses raw `Stream<BetaRawMessageStreamEvent>` (not
 * `BetaMessageStream`) to avoid O(n²) partial JSON parsing in tool input
 * accumulation.
 */
import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  type ClientOptions,
} from '@anthropic-ai/sdk'
import {
  applyAnthropicRequestFeatures,
  describeAnthropicCacheFeatures,
} from './anthropicFeatures.js'
import type {
  BetaMessageStreamParams,
  BetaRawMessageStreamEvent,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { Stream } from '@anthropic-ai/sdk/streaming.mjs'
import { randomUUID } from 'crypto'
import {
  getIsNonInteractiveSession,
  getSessionId,
} from '../../../bootstrap/state.js'
import { CLIENT_REQUEST_ID_HEADER } from '../../../constants/api.js'
import type { DomainStreamEvent } from '../../../types/domain.js'
import {
  anthropicMessageToDomain,
  createAnthropicStreamEventConverter,
  type WireStreamEvent,
} from '../../../types/domainConversion.js'
import {
  checkAndRefreshOAuthTokenIfNeeded,
  getAnthropicApiKey,
  getApiKeyFromApiKeyHelper,
} from '../../../utils/auth.js'
import { isDebugToStdErr, logForDebugging } from '../../../utils/debug.js'
import { getClaudeTlsFetch } from './antigravityTlsShim.js'
import { tapResponseActivity } from './native-fetch-helpers.js'
import { getUserAgent } from '../../../utils/http.js'
import { resolveApiKey, resolveBearerToken } from './authResolution.js'
import {
  deriveCapabilities,
  getProviderRegistry,
} from '../../../utils/model/providerRegistry.js'
import type { ResolvedProviderTarget } from '../adapter.js'
import { resolveProviderForModel } from './resolve.js'
import { normalizeModelStringForAPI } from '../../../utils/model/modelResolution.js'
import {
  fromHttpStatus,
  type NormalizedApiError,
} from '../../../utils/normalizedError.js'
import { getProxyFetchOptions } from '../../../utils/proxy.js'
import {
  MAX_TIMEOUT_MS,
  type ProviderConfig,
  type ProviderType,
} from '../../../utils/settings/types.js'
import {
  getAdditionalHeaders,
  hasThinkingBlocks,
  resolveTokenCountUrl,
  TOKEN_COUNT_THINKING_BUDGET,
  TOKEN_COUNT_UNSUPPORTED_STATUSES,
  type ProviderAdapter,
  type TokenBreakdown,
  type TokenCountMessageParam,
  type TokenCountToolParam,
} from '../adapter.js'
import {
  DomainConnectionError,
  DomainConnectionTimeoutError,
  DomainTransportError,
  DomainUserAbortError,
} from '../domain-errors.js'
import type {
  DomainMessageRequest,
  DomainMessageResponse,
  DomainStreamingResponse,
} from '../domain-transport.js'
import {
  buildAnthropicWireBody,
  domainMessagesToAnthropicWire,
} from './anthropic-wire-body.js'

// ── Anthropic SDK client factory (private to this adapter) ──────────

function createStderrLogger(): ClientOptions['logger'] {
  return {
    error: (msg, ...args) =>
      // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
      console.error('[Anthropic SDK ERROR]', msg, ...args),
    // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
    warn: (msg, ...args) => console.error('[Anthropic SDK WARN]', msg, ...args),
    // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
    info: (msg, ...args) => console.error('[Anthropic SDK INFO]', msg, ...args),
    debug: (msg, ...args) =>
      // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
      console.error('[Anthropic SDK DEBUG]', msg, ...args),
  }
}

function getCustomHeaders(): Record<string, string> {
  const customHeaders: Record<string, string> = {}
  const customHeadersEnv = process.env.ANTHROPIC_CUSTOM_HEADERS

  if (!customHeadersEnv) return customHeaders

  const headerStrings = customHeadersEnv.split(/\n|\r\n/)

  for (const headerString of headerStrings) {
    if (!headerString.trim()) continue

    const colonIdx = headerString.indexOf(':')
    if (colonIdx === -1) continue
    const name = headerString.slice(0, colonIdx).trim()
    const value = headerString.slice(colonIdx + 1).trim()
    if (name) {
      customHeaders[name] = value
    }
  }

  return customHeaders
}

async function configureApiKeyHeaders(
  headers: Record<string, string>,
  isNonInteractiveSession: boolean,
): Promise<void> {
  const token =
    process.env.ANTHROPIC_AUTH_TOKEN ||
    (await getApiKeyFromApiKeyHelper(isNonInteractiveSession))
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
}

function resolveAuthHeaders(
  provider: ResolvedProviderTarget,
): Record<string, string> {
  const auth = provider.config.auth
  if (!auth) return {}

  switch (auth.active) {
    case 'apiKey': {
      const key = resolveApiKey(auth)
      if (!key) return {}
      if (provider.config.type === 'anthropic') {
        return { 'x-api-key': key }
      }
      return { Authorization: `Bearer ${key}` }
    }
    case 'bearer': {
      const token = resolveBearerToken(auth)
      if (!token) return {}
      return { Authorization: `Bearer ${token}` }
    }
    case 'oauth': {
      const token = auth.oauth?.accessToken
      if (!token) return {}
      return { Authorization: `Bearer ${token}` }
    }
    default:
      return {}
  }
}

function buildFetch(
  fetchOverride: ClientOptions['fetch'],
  source: string | undefined,
  model?: string,
  onActivity?: () => void,
): ClientOptions['fetch'] {
  const inner = fetchOverride ?? globalThis.fetch
  const injectClientRequestId = model
    ? getProviderRegistry().getCapability(model, 'clientRequestId')
    : getProviderRegistry().getCapabilities().clientRequestId
  return async (input, init) => {
    const headers = new Headers(init?.headers)
    if (injectClientRequestId && !headers.has(CLIENT_REQUEST_ID_HEADER)) {
      headers.set(CLIENT_REQUEST_ID_HEADER, randomUUID())
    }

    const body = init?.body
    let url = ''
    try {
      url = input instanceof Request ? input.url : String(input)
      const id = headers.get(CLIENT_REQUEST_ID_HEADER)
      logForDebugging(
        `[API REQUEST] ${new URL(url).pathname}${id ? ` ${CLIENT_REQUEST_ID_HEADER}=${id}` : ''} source=${source ?? 'unknown'}`,
      )
    } catch {
      // never let logging crash the fetch
    }

    // Direct Anthropic traffic re-originates through the ag-tls relay with its
    // node24 TLS profile (the official CLI's Node.js ClientHello). The
    // relay is optional here: when unavailable, fall back to the native stack.
    if (url.startsWith('https://api.anthropic.com/')) {
      try {
        const tlsFetch = await getClaudeTlsFetch()
        if (tlsFetch) {
          return tapResponseActivity(
            await tlsFetch(input, { ...init, headers, body }),
            onActivity,
          )
        }
      } catch {
        // relay failure is non-fatal — use the native fetch below
      }
    }
    return tapResponseActivity(
      await inner(input, { ...init, headers, body }),
      onActivity,
    )
  }
}

async function createClientForProvider(
  provider: ResolvedProviderTarget,
  baseArgs: Record<string, unknown>,
  opts: { apiKey?: string } = {},
): Promise<Anthropic | null> {
  const { config } = provider

  if (config.type !== 'anthropic') {
    return null
  }

  const clientConfig: ConstructorParameters<typeof Anthropic>[0] = {
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
    ...baseArgs,
    ...(isDebugToStdErr() && { logger: createStderrLogger() }),
  }

  const authActive = config.auth?.active
  if (authActive === 'oauth') {
    const token = config.auth?.oauth?.accessToken
    clientConfig.apiKey = null
    clientConfig.authToken = token || undefined
  } else if (authActive === 'bearer') {
    const headers = resolveAuthHeaders(provider)
    clientConfig.apiKey = 'bearer-placeholder'
    clientConfig.defaultHeaders = {
      ...(clientConfig.defaultHeaders as Record<string, string>),
      ...headers,
    }
  } else {
    const authHeaders = resolveAuthHeaders(provider)
    const resolvedKey =
      authHeaders['x-api-key'] || opts.apiKey || getAnthropicApiKey()
    clientConfig.apiKey = resolvedKey || ''
  }

  return new Anthropic(clientConfig)
}

async function getAnthropicClient({
  apiKey,
  maxRetries,
  model,
  provider,
  fetchOverride,
  source,
  cacheKey,
  onActivity,
}: {
  apiKey?: string
  maxRetries: number
  /** Wire model ID — used for capability lookups and logging. */
  model?: string
  /**
   * The provider this request resolved to. Callers on the request path
   * always pass this; strict resolution from `model` is the fallback for
   * auxiliary calls (e.g. token counting).
   */
  provider?: ResolvedProviderTarget
  fetchOverride?: ClientOptions['fetch']
  source?: string
  cacheKey?: string
  onActivity?: () => void
}): Promise<Anthropic> {
  const resolved = provider ?? resolveProviderForModel(model)
  const attributionEnabled = deriveCapabilities(
    resolved.config,
  ).claudeAttribution
  const sessionId = cacheKey ?? getSessionId()

  const customHeaders = getCustomHeaders()
  const defaultHeaders: { [key: string]: string } = {
    ...(attributionEnabled && { 'User-Agent': getUserAgent() }),
    ...getAdditionalHeaders(resolved),
    ...customHeaders,
    // Official Claude Code identity is reserved for attribution providers;
    // proxy/API-key providers still propagate a neutral per-session id.
    ...(attributionEnabled
      ? { 'x-app': 'cli', 'X-Claude-Code-Session-Id': sessionId }
      : { 'session-id': sessionId }),
  }

  logForDebugging(
    `[API:request] Creating client, ANTHROPIC_CUSTOM_HEADERS present: ${!!process.env.ANTHROPIC_CUSTOM_HEADERS}, has Authorization header: ${!!customHeaders['Authorization']}`,
  )

  logForDebugging('[API:auth] OAuth token check starting')
  await checkAndRefreshOAuthTokenIfNeeded()
  logForDebugging('[API:auth] OAuth token check complete')

  // A provider with explicit auth carries its own headers (resolved from
  // its config in createClientForProvider). Only a provider with no auth
  // block — env-var mode — picks up ANTHROPIC_AUTH_TOKEN / apiKeyHelper.
  if (!resolved.config.auth?.active) {
    await configureApiKeyHeaders(defaultHeaders, getIsNonInteractiveSession())
  }

  const resolvedFetch = buildFetch(fetchOverride, source, model, onActivity)

  const ARGS = {
    defaultHeaders,
    maxRetries,
    // Timeout enforcement lives in requestTimeout.ts. Disable the SDK's own
    // timer with the largest safe setTimeout delay (0 would abort immediately).
    timeout: MAX_TIMEOUT_MS,
    dangerouslyAllowBrowser: true,
    fetchOptions: getProxyFetchOptions({
      forAnthropicAPI: true,
    }) as ClientOptions['fetchOptions'],
    ...(resolvedFetch && {
      fetch: resolvedFetch,
    }),
  }

  const client = await createClientForProvider(resolved, ARGS, { apiKey })
  if (client) return client

  throw new Error(
    `Provider "${resolved.providerName}" has type "${resolved.config.type}", which speaks a different wire format; ` +
      'route this request through its own adapter.',
  )
}

// ── SDK-specific helpers (private to this adapter) ───────────────────

function wrapSdkError(
  error: unknown,
  providerType: ProviderType,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
): never {
  if (error instanceof DomainTransportError) throw error
  if (error instanceof DomainUserAbortError) throw error

  if (error instanceof APIUserAbortError) {
    throw new DomainUserAbortError()
  }

  if (error instanceof APIConnectionTimeoutError) {
    const normalized = normalizeError(
      { cause: error, mid_stream: true },
      providerType,
    )
    throw new DomainConnectionTimeoutError({
      normalized: { ...normalized, kind: 'transport' },
      cause: error,
      raw: error,
    })
  }

  if (error instanceof APIConnectionError) {
    const normalized = normalizeError(
      { cause: error, mid_stream: true },
      providerType,
    )
    throw new DomainConnectionError({
      normalized: { ...normalized, kind: 'transport' },
      cause: error,
      raw: error,
    })
  }

  if (error instanceof APIError) {
    const normalized = normalizeError(
      {
        status: error.status,
        body: (error as unknown as { error?: unknown }).error ?? error.message,
        headers: error.headers,
      },
      providerType,
    )
    const headers = error.headers
      ? Object.fromEntries(error.headers.entries())
      : undefined
    throw new DomainTransportError({
      normalized,
      status: error.status,
      requestID: error.requestID ?? undefined,
      headers,
      raw: error,
    })
  }

  const normalized: NormalizedApiError = {
    kind: 'transport',
    message: error instanceof Error ? error.message : String(error),
    providerType,
    raw: error,
  }
  throw new DomainConnectionError({
    normalized,
    cause: error,
    raw: error,
  })
}

function makeStreamingResponse(
  sdkStream: Stream<BetaRawMessageStreamEvent>,
  sdkResponse: Response | undefined,
  requestId: string | null | undefined,
  providerType: ProviderType,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
): DomainStreamingResponse {
  async function* convertEvents(): AsyncGenerator<DomainStreamEvent> {
    const convertStreamEvent = createAnthropicStreamEventConverter()
    try {
      for await (const event of sdkStream) {
        const domainEvent = convertStreamEvent(
          event as unknown as WireStreamEvent,
        )
        if (domainEvent) yield domainEvent
      }
    } catch (error) {
      if (error instanceof DomainUserAbortError) throw error
      if (error instanceof DomainTransportError) throw error

      if (error instanceof APIUserAbortError) {
        throw new DomainUserAbortError()
      }

      wrapSdkError(error, providerType, normalizeError)
    }
  }

  const responseHeaders = sdkResponse?.headers
    ? Object.fromEntries(sdkResponse.headers.entries())
    : undefined

  return {
    stream: convertEvents(),
    requestId: requestId ?? undefined,
    responseHeaders,
    abort() {
      sdkStream.controller.abort()
    },
    release() {
      try {
        sdkStream.controller.abort()
      } catch {}
      if (sdkResponse?.body) {
        sdkResponse.body.cancel().catch(() => {})
      }
    },
  }
}

// ── Token counting via Anthropic endpoint ───────────────────────────

async function countTokensViaAnthropicEndpoint({
  messages,
  tools,
  model,
  betas,
  system,
  endpoint,
}: {
  messages: TokenCountMessageParam[]
  tools: TokenCountToolParam[]
  model: string
  betas: string[]
  system?: string
  endpoint?: string
}): Promise<number | null> {
  const containsThinking = hasThinkingBlocks(messages)
  const wireMessages =
    messages.length > 0 ? messages : [{ role: 'user', content: 'foo' }]

  if (endpoint) {
    const provider = resolveProviderForModel(model)
    const url = resolveTokenCountUrl(provider.config.baseUrl, endpoint, '')
    if (!url) return null
    const authHeaders = resolveAuthHeaders(provider)
    const attributionEnabled = deriveCapabilities(
      provider.config,
    ).claudeAttribution
    const headers: Record<string, string> = {
      ...getAdditionalHeaders(provider),
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...(attributionEnabled && { 'User-Agent': getUserAgent() }),
      ...authHeaders,
      ...(betas.length > 0 && { 'anthropic-beta': betas.join(',') }),
    }
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: normalizeModelStringForAPI(model),
        messages: wireMessages,
        tools,
        ...(system && { system }),
        ...(containsThinking && {
          thinking: {
            type: 'enabled',
            budget_tokens: TOKEN_COUNT_THINKING_BUDGET,
          },
        }),
      }),
    })
    if (TOKEN_COUNT_UNSUPPORTED_STATUSES.has(response.status)) return null
    if (!response.ok) {
      throw new Error(
        `Anthropic token-count endpoint failed: ${response.status} ${await response.text()}`,
      )
    }
    const json = (await response.json()) as { input_tokens?: unknown }
    if (typeof json.input_tokens !== 'number') {
      throw new Error('Anthropic token-count endpoint returned no input_tokens')
    }
    return json.input_tokens
  }

  const anthropic = await getAnthropicClient({
    maxRetries: 1,
    model,
    source: 'count_tokens',
  })
  let response: { input_tokens?: unknown }
  try {
    response = (await anthropic.beta.messages.countTokens({
      model: normalizeModelStringForAPI(model),
      messages: wireMessages,
      tools,
      ...(system && { system }),
      ...(betas.length > 0 && { betas }),
      ...(containsThinking && {
        thinking: {
          type: 'enabled',
          budget_tokens: TOKEN_COUNT_THINKING_BUDGET,
        },
      }),
    } as unknown as Parameters<
      typeof anthropic.beta.messages.countTokens
    >[0])) as {
      input_tokens?: unknown
    }
  } catch (error) {
    if (
      error instanceof APIError &&
      error.status !== undefined &&
      TOKEN_COUNT_UNSUPPORTED_STATUSES.has(error.status)
    ) {
      return null
    }
    throw error
  }
  if (typeof response.input_tokens !== 'number') {
    throw new Error('Anthropic token-count endpoint returned no input_tokens')
  }
  return response.input_tokens
}

// ── Adapter ──────────────────────────────────────────────────────────

export const anthropicAdapter: ProviderAdapter = {
  providerType: 'anthropic',

  applyRequestFeatures(request, model, intent) {
    applyAnthropicRequestFeatures(request, model, intent)
  },

  describeCacheRelevantFeatures(model, intent) {
    return describeAnthropicCacheFeatures(model, intent)
  },

  async createStream(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
    onActivity?: () => void,
  ): Promise<DomainStreamingResponse> {
    const client = await getAnthropicClient({
      maxRetries: 0,
      provider,
      model: request.model,
      source: 'adapter',
      fetchOverride,
      cacheKey: request.cacheKey,
      onActivity,
    })
    const params = buildAnthropicWireBody(
      request,
    ) as unknown as BetaMessageStreamParams

    try {
      const result = await client.beta.messages
        .create(
          { ...params, stream: true },
          {
            signal,
            ...(request.clientRequestId && {
              headers: { 'x-client-request-id': request.clientRequestId },
            }),
          },
        )
        .withResponse()
      return makeStreamingResponse(
        result.data,
        result.response,
        result.request_id,
        'anthropic',
        this.normalizeError,
      )
    } catch (error) {
      wrapSdkError(error, 'anthropic', this.normalizeError)
    }
  },

  async createMessage(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
  ): Promise<DomainMessageResponse> {
    const configApiKey = provider.config.auth?.apiKey?.key
    const client = await getAnthropicClient({
      maxRetries: 0,
      provider,
      model: request.model,
      source: 'adapter',
      fetchOverride,
      cacheKey: request.cacheKey,
      ...(configApiKey && { apiKey: configApiKey }),
    })
    const params = buildAnthropicWireBody(
      request,
    ) as unknown as BetaMessageStreamParams

    try {
      const result = await client.beta.messages
        .create(
          { ...params, stream: false },
          {
            signal,
            ...(request.clientRequestId && {
              headers: { 'x-client-request-id': request.clientRequestId },
            }),
          },
        )
        .withResponse()
      return {
        message: anthropicMessageToDomain(
          result.data as unknown as Parameters<
            typeof anthropicMessageToDomain
          >[0],
        ),
        requestId: result.request_id ?? undefined,
        responseHeaders: Object.fromEntries(result.response.headers.entries()),
      }
    } catch (error) {
      wrapSdkError(error, 'anthropic', this.normalizeError)
    }
  },

  async countTokens(
    messages: TokenCountMessageParam[],
    tools: TokenCountToolParam[],
    model: string,
    options?: { system?: string; betas?: string[]; endpoint?: string },
  ): Promise<TokenBreakdown | null> {
    const inputTokens = await countTokensViaAnthropicEndpoint({
      messages: domainMessagesToAnthropicWire(messages),
      tools,
      model,
      betas: options?.betas ?? [],
      system: options?.system,
      endpoint: options?.endpoint,
    })
    if (inputTokens === null) return null
    return { inputTokens, outputTokens: 0 }
  },

  normalizeError(raw: unknown, providerType: ProviderType): NormalizedApiError {
    const r = (raw ?? {}) as {
      status?: number
      body?: unknown
      headers?: Headers | Record<string, string>
      mid_stream?: boolean
      cause?: unknown
    }
    let innerType: string | undefined
    let innerMessage: string | undefined
    if (r.body) {
      try {
        const parsed =
          typeof r.body === 'string'
            ? (JSON.parse(r.body) as {
                error?: { type?: string; message?: string }
              })
            : (r.body as { error?: { type?: string; message?: string } })
        innerType = parsed?.error?.type
        innerMessage = parsed?.error?.message
      } catch {
        // body is not JSON; leave undefined.
      }
    }

    if (typeof r.status === 'number') {
      const base = fromHttpStatus(
        r.status,
        innerMessage ??
          (typeof r.body === 'string' ? r.body : `HTTP ${r.status}`),
        providerType,
        r.headers,
        raw,
      )
      if (innerType === 'overloaded_error') {
        return { ...base, kind: 'overloaded' }
      }
      if (innerType === 'rate_limit_error') {
        return { ...base, kind: 'rate_limit' }
      }
      return base
    }

    if (innerType === 'overloaded_error') {
      return {
        kind: 'overloaded',
        message: innerMessage ?? 'overloaded',
        providerType,
        raw,
      }
    }
    if (innerType === 'rate_limit_error') {
      return {
        kind: 'rate_limit',
        message: innerMessage ?? 'rate limited',
        providerType,
        raw,
      }
    }
    const causeMsg =
      r.cause instanceof Error
        ? r.cause.message
        : String(r.cause ?? 'stream error')
    return {
      kind: 'transport',
      message: innerMessage ?? causeMsg,
      providerType,
      raw,
    }
  },
}
