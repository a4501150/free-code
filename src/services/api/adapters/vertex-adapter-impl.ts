import {
  applyAnthropicRequestFeatures,
  describeAnthropicCacheFeatures,
} from './anthropicFeatures.js'
import { VERTEX_COUNT_TOKENS_ALLOWED_BETAS } from '../../../constants/betas.js'
import {
  anthropicMessageToDomain,
  type WireMessage,
} from '../../../types/domainConversion.js'
import { getSessionId } from '../../../bootstrap/state.js'
import { getUserAgent } from '../../../utils/http.js'
import { normalizeModelStringForAPI } from '../../../utils/model/modelResolution.js'
import {
  getProviderRegistry,
  type ResolvedProvider,
} from '../../../utils/model/providerRegistry.js'
import type { NormalizedApiError } from '../../../utils/normalizedError.js'
import { requireGoogleAccessToken } from './googleAuth.js'
import type {
  ProviderConfig,
  ProviderType,
} from '../../../utils/settings/types.js'
import {
  getAdditionalHeaders,
  hasThinkingBlocks,
  resolveTokenCountUrl,
  TOKEN_COUNT_MAX_TOKENS,
  TOKEN_COUNT_THINKING_BUDGET,
  TOKEN_COUNT_UNSUPPORTED_STATUSES,
  type ProviderAdapter,
  type ResolvedProviderTarget,
  type TokenBreakdown,
  type TokenCountMessageParam,
  type TokenCountToolParam,
} from '../adapter.js'
import {
  DomainConnectionError,
  DomainTransportError,
  DomainUserAbortError,
} from '../domain-errors.js'
import type {
  DomainMessageRequest,
  DomainMessageResponse,
  DomainStreamingResponse,
} from '../domain-transport.js'
import { anthropicAdapter } from './anthropic-adapter-impl.js'
import { parseAnthropicSSEStream } from './anthropic-sse-parser.js'
import {
  buildAnthropicWireBody,
  domainMessagesToAnthropicWire,
} from './anthropic-wire-body.js'
import {
  assertOkResponse,
  assertResponseBody,
  handleFetchError,
  makeStreamingResponse,
  tapResponseActivity,
} from './native-fetch-helpers.js'

async function getVertexAccessToken(
  config: ProviderConfig,
): Promise<{ token: string; projectId?: string }> {
  return requireGoogleAccessToken(config, 'vertex')
}

function getVertexBaseUrl(config: ProviderConfig): string {
  const region = config.auth?.gcp?.region || 'us-east5'
  return (
    config.baseUrl ||
    (region === 'global'
      ? 'https://aiplatform.googleapis.com/v1'
      : `https://${region}-aiplatform.googleapis.com/v1`)
  )
}

function getVertexUrl(
  baseUrl: string,
  projectId: string,
  region: string,
  model: string,
  action: string,
): string {
  return `${baseUrl.replace(/\/$/, '')}/projects/${projectId}/locations/${region}/publishers/anthropic/models/${model}:${action}`
}

function applyVertexTransforms(body: Record<string, unknown>): {
  model: string
  body: Record<string, unknown>
} {
  const model = body.model as string
  const vertexBody = { ...body }
  delete vertexBody.model
  vertexBody.anthropic_version = 'vertex-2023-10-16'

  if (vertexBody.betas) {
    vertexBody.anthropic_beta = vertexBody.betas
    delete vertexBody.betas
  }

  return { model, body: vertexBody }
}

export const vertexAnthropicAdapter: ProviderAdapter = {
  providerType: 'vertex',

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
    const { config } = provider
    const fetch = fetchOverride ?? globalThis.fetch
    const region = config.auth?.gcp?.region || 'us-east5'
    const baseUrl = getVertexBaseUrl(config)
    const authResult = await getVertexAccessToken(config)
    const projectId = config.auth?.gcp?.projectId || authResult.projectId || ''

    const wireBody = buildAnthropicWireBody(request)
    wireBody.stream = true
    const { model, body: vertexBody } = applyVertexTransforms(wireBody)

    const url = getVertexUrl(
      baseUrl,
      projectId,
      region,
      model,
      'streamRawPredict',
    )

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          ...getAdditionalHeaders(provider),
          'Content-Type': 'application/json',
          // The official CLI reaches Vertex through the Anthropic SDK, which
          // sends the claude-cli UA; match it on this raw-fetch path.
          'User-Agent': getUserAgent(),
          // Pins Anthropic-on-Vertex prompt cache to one serving replica.
          'X-Vertex-Ai-Session-Id': request.cacheKey ?? getSessionId(),
          Authorization: `Bearer ${authResult.token}`,
          ...(request.clientRequestId && {
            'x-client-request-id': request.clientRequestId,
          }),
        },
        body: JSON.stringify(vertexBody),
        signal,
      })
    } catch (error) {
      handleFetchError(error, signal, 'vertex', this.normalizeError)
    }

    await assertOkResponse(response, 'vertex', this.normalizeError)

    const activeResponse = tapResponseActivity(response, onActivity)
    const responseBody = assertResponseBody(activeResponse, 'vertex')
    const stream = parseAnthropicSSEStream(
      responseBody,
      'vertex',
      this.normalizeError,
    )

    return makeStreamingResponse({
      response: activeResponse,
      stream,
      requestIdHeader: 'x-request-id',
    })
  },

  async createMessage(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
  ): Promise<DomainMessageResponse> {
    const { config } = provider
    const fetch = fetchOverride ?? globalThis.fetch
    const region = config.auth?.gcp?.region || 'us-east5'
    const baseUrl = getVertexBaseUrl(config)
    const authResult = await getVertexAccessToken(config)
    const projectId = config.auth?.gcp?.projectId || authResult.projectId || ''

    const wireBody = buildAnthropicWireBody(request)
    wireBody.stream = false
    const { model, body: vertexBody } = applyVertexTransforms(wireBody)

    const url = getVertexUrl(baseUrl, projectId, region, model, 'rawPredict')

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          ...getAdditionalHeaders(provider),
          'Content-Type': 'application/json',
          // The official CLI reaches Vertex through the Anthropic SDK, which
          // sends the claude-cli UA; match it on this raw-fetch path.
          'User-Agent': getUserAgent(),
          // Pins Anthropic-on-Vertex prompt cache to one serving replica.
          'X-Vertex-Ai-Session-Id': request.cacheKey ?? getSessionId(),
          Authorization: `Bearer ${authResult.token}`,
          ...(request.clientRequestId && {
            'x-client-request-id': request.clientRequestId,
          }),
        },
        body: JSON.stringify(vertexBody),
        signal,
      })
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new DomainUserAbortError()
      }
      const normalized = this.normalizeError(
        { cause: error, mid_stream: false },
        'vertex',
      )
      throw new DomainConnectionError({
        normalized: { ...normalized, kind: 'transport' },
        cause: error,
        raw: error,
      })
    }

    if (!response.ok) {
      const errorText = await response.text()
      const normalized = this.normalizeError(
        { status: response.status, body: errorText, headers: response.headers },
        'vertex',
      )
      throw new DomainTransportError({
        normalized,
        status: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        raw: { status: response.status, body: errorText },
      })
    }

    const json = (await response.json()) as WireMessage
    return {
      message: anthropicMessageToDomain(json),
      requestId: response.headers.get('x-request-id') ?? undefined,
      responseHeaders: Object.fromEntries(response.headers.entries()),
    }
  },

  async countTokens(
    messages: TokenCountMessageParam[],
    tools: TokenCountToolParam[],
    model: string,
    options?: { system?: string; betas?: string[]; endpoint?: string },
  ): Promise<TokenBreakdown | null> {
    const resolved = getProviderRegistry().getProviderForModel(
      model,
    ) as ResolvedProvider | null
    if (!resolved || resolved.config.type !== 'vertex') return null

    const config = resolved.config
    const region = config.auth?.gcp?.region || 'us-east5'
    const baseUrl = getVertexBaseUrl(config)
    const authResult = await getVertexAccessToken(config)
    const projectId = config.auth?.gcp?.projectId || authResult.projectId || ''

    const betas = options?.betas ?? []
    const filteredBetas = betas.filter(b =>
      VERTEX_COUNT_TOKENS_ALLOWED_BETAS.has(b),
    )
    const wireMessages = domainMessagesToAnthropicWire(messages)
    const containsThinking = hasThinkingBlocks(wireMessages)
    const normalizedModel = normalizeModelStringForAPI(model)

    const body: Record<string, unknown> = {
      anthropic_version: 'vertex-2023-10-16',
      messages:
        wireMessages.length > 0
          ? wireMessages
          : [{ role: 'user', content: 'foo' }],
      model: normalizedModel,
      tools,
      ...(options?.system && { system: options.system }),
      ...(filteredBetas.length > 0 && { anthropic_beta: filteredBetas }),
      ...(containsThinking && {
        thinking: {
          type: 'enabled',
          budget_tokens: TOKEN_COUNT_THINKING_BUDGET,
        },
        max_tokens: TOKEN_COUNT_MAX_TOKENS,
      }),
    }

    const defaultUrl = `${baseUrl.replace(/\/$/, '')}/projects/${projectId}/locations/${region}/publishers/anthropic/models/${normalizedModel}:countTokens`
    const countTokensUrl = resolveTokenCountUrl(
      config.baseUrl ?? baseUrl,
      options?.endpoint,
      defaultUrl,
    )
    if (!countTokensUrl) return null

    const response = await globalThis.fetch(countTokensUrl, {
      method: 'POST',
      headers: {
        ...getAdditionalHeaders(resolved),
        'Content-Type': 'application/json',
        // The official CLI reaches Vertex through the Anthropic SDK, which
        // sends the claude-cli UA; match it on this raw-fetch path.
        'User-Agent': getUserAgent(),
        'X-Vertex-Ai-Session-Id': getSessionId(),
        Authorization: `Bearer ${authResult.token}`,
      },
      body: JSON.stringify(body),
    })

    if (TOKEN_COUNT_UNSUPPORTED_STATUSES.has(response.status)) return null
    if (!response.ok) {
      throw new Error(
        `Vertex token-count endpoint failed: ${response.status} ${await response.text()}`,
      )
    }

    const json = (await response.json()) as Record<string, unknown>
    if (typeof json.input_tokens !== 'number') {
      throw new Error('Vertex token-count endpoint returned no input_tokens')
    }
    return { inputTokens: json.input_tokens, outputTokens: 0 }
  },

  normalizeError(raw: unknown, providerType: ProviderType): NormalizedApiError {
    return anthropicAdapter.normalizeError(raw, providerType)
  },
}
