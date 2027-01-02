/**
 * OpenAI Chat Completions adapter.
 *
 * Implements native domain transport: converts DomainMessageRequest → OpenAI
 * Chat Completions JSON, makes the HTTP request directly, parses OpenAI SSE
 * events, and yields DomainStreamEvents — no Anthropic SDK intermediary.
 *
 * Token counting uses the OpenAI Responses `input_tokens` endpoint
 * (`POST {baseUrl}/responses/input_tokens`); providers that do not implement
 * it are negative-cached and fall back to the calibrated local estimator.
 */
import { getSessionId } from '../../../bootstrap/state.js'
import {
  getAdditionalHeaders,
  type ProviderAdapter,
  type ResolvedProviderTarget,
  type TokenBreakdown,
  type TokenCountMessageParam,
  type TokenCountToolParam,
} from '../adapter.js'
import type {
  ProviderConfig,
  ProviderType,
} from '../../../utils/settings/types.js'
import {
  fromHttpStatus,
  type NormalizedApiError,
} from '../../../utils/normalizedError.js'
import type {
  DomainMessageRequest,
  DomainMessageResponse,
  DomainStreamingResponse,
  DomainMessageParam,
  DomainSystemBlock,
  DomainToolDefinition,
} from '../domain-transport.js'
import type {
  DomainAssistantContent,
  DomainContentBlock,
  DomainStreamEvent,
  DomainStopReason,
  DomainUserContentBlock,
  OpenAIChatCompletionsProviderState,
} from '../../../types/domain.js'
import {
  DomainTransportError,
  DomainConnectionError,
  DomainUserAbortError,
} from '../domain-errors.js'
import {
  assertOkResponse,
  handleFetchError,
  makeStreamingResponse,
  tapResponseActivity,
} from './native-fetch-helpers.js'
import { ensureCodexLoginFresh } from '../../oauth/logins/codex.js'
import { resolveApiKey, resolveBearerToken } from './authResolution.js'

// ── Auth resolution ─────────────────────────────────────────────────

async function resolveOpenAIChatCompletionsAuthHeaders(
  config: ProviderConfig,
): Promise<Record<string, string>> {
  const auth = config.auth
  let token: string | undefined
  if (auth?.active === 'apiKey') {
    token = resolveApiKey(auth)
  } else if (auth?.active === 'bearer') {
    token = resolveBearerToken(auth)
  } else if (auth?.active === 'oauth') {
    token = (await ensureCodexLoginFresh(config))?.accessToken
  }

  return token ? { Authorization: `Bearer ${token}` } : {}
}

// ── Token counting ──────────────────────────────────────────────────

import { buildOpenAIResponsesInputTokensBody } from './openai-tokenization.js'
import { getProviderRegistry } from '../../../utils/model/providerRegistry.js'
import { normalizeModelStringForAPI } from '../../../utils/model/modelResolution.js'
import {
  resolveTokenCountUrl,
  TOKEN_COUNT_UNSUPPORTED_STATUSES,
} from '../adapter.js'

// ── OpenAI wire types ───────────────────────────────────────────────

interface OpenAIChatMessage {
  role: string
  content?: string | Array<Record<string, unknown>> | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
  name?: string
  // OpenAI-compatible endpoints disagree on which field carries reasoning:
  // `reasoning_content` (DeepSeek, xAI, Qwen, Kimi, GLM, Fireworks,
  // llama-server), `reasoning` (Groq, Together, vLLM), or OpenRouter's
  // `reasoning_details[]`, the only lossless one because it carries
  // signatures and encrypted blocks.
  reasoning_content?: string
  reasoning?: string
  reasoning_details?: unknown[]
}

import { toPresentedToolSchema } from './strictPresentedSchema.js'

interface OpenAIChatTool {
  type: 'function'
  function: {
    name: string
    description?: string
    parameters?: Record<string, unknown>
  }
}

// ── Domain → OpenAI request translation ─────────────────────────────

function domainToolsToOpenAI(tools: DomainToolDefinition[]): OpenAIChatTool[] {
  return tools.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      parameters: toPresentedToolSchema(tool.input_schema),
    },
  }))
}

function domainMessagesToOpenAI(
  messages: DomainMessageParam[],
): OpenAIChatMessage[] {
  const result: OpenAIChatMessage[] = []

  for (const msg of messages) {
    if (msg.role === 'user') {
      const contentParts: Array<Record<string, unknown>> = []
      const toolResults: Array<{ toolUseId: string; content: string }> = []

      for (const block of msg.content) {
        if (block.type === 'tool_result') {
          let outputText = ''
          if (typeof block.content === 'string') {
            outputText = block.content
          } else if (Array.isArray(block.content)) {
            outputText = block.content
              .map(c => {
                if (c.type === 'text')
                  return (c as { text?: string }).text ?? ''
                if (c.type === 'image') return '[Image data]'
                return ''
              })
              .join('\n')
          }
          toolResults.push({
            toolUseId: block.tool_use_id || '',
            content: outputText,
          })
        } else if (block.type === 'text') {
          contentParts.push({ type: 'text', text: block.text })
        } else if (block.type === 'image') {
          const src = block.source
          if (src.type === 'base64') {
            contentParts.push({
              type: 'image_url',
              image_url: {
                url: `data:${src.media_type};base64,${src.data}`,
              },
            })
          }
        }
      }

      for (const tr of toolResults) {
        result.push({
          role: 'tool',
          tool_call_id: tr.toolUseId,
          content: tr.content,
        })
      }

      if (contentParts.length === 1 && contentParts[0].type === 'text') {
        result.push({ role: 'user', content: contentParts[0].text as string })
      } else if (contentParts.length > 0) {
        result.push({ role: 'user', content: contentParts })
      }
    } else if (msg.role === 'assistant') {
      let textContent = ''
      const toolCalls: NonNullable<OpenAIChatMessage['tool_calls']> = []

      // Which field to echo reasoning back into is whichever one the endpoint
      // used on the way in, recorded per block. Endpoints that reject unknown
      // assistant-message fields opt out via the
      // preservesReasoningAcrossTurns capability, which strips these blocks
      // before they reach the adapter.
      let reasoningField: 'reasoning_content' | 'reasoning' | undefined
      let reasoningText = ''
      const reasoningDetails: unknown[] = []

      for (const block of msg.content) {
        const state = (
          block as {
            providerState?: {
              openaiChatCompletions?: OpenAIChatCompletionsProviderState
            }
          }
        ).providerState?.openaiChatCompletions
        if (state?.details?.length) {
          reasoningDetails.push(...state.details)
        }
        if (block.type === 'text') {
          textContent += block.text
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id || `call_${Date.now()}`,
            type: 'function',
            function: {
              name: block.name || '',
              arguments: JSON.stringify(block.input || {}),
            },
          })
        } else if (block.type === 'reasoning') {
          if (state?.field) {
            reasoningField ??= state.field
            reasoningText += block.text
          }
        }
      }

      const assistantMsg: OpenAIChatMessage = {
        role: 'assistant',
        content: textContent || null,
      }
      if (toolCalls.length > 0) {
        assistantMsg.tool_calls = toolCalls
      }
      if (reasoningDetails.length > 0) {
        assistantMsg.reasoning_details = reasoningDetails
      }
      if (reasoningField && reasoningText) {
        assistantMsg[reasoningField] = reasoningText
      }
      result.push(assistantMsg)
    }
  }

  return result
}

function domainRequestToOpenAIBody(
  request: DomainMessageRequest,
): Record<string, unknown> {
  const messages: OpenAIChatMessage[] = []

  if (request.system && request.system.length > 0) {
    const systemText = request.system
      .filter(b => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('\n')
    if (systemText) {
      messages.push({ role: 'system', content: systemText })
    }
  }

  messages.push(...domainMessagesToOpenAI(request.messages))

  const body: Record<string, unknown> = {
    model: request.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  }

  if (request.tools && request.tools.length > 0) {
    body.tools = domainToolsToOpenAI(request.tools)
    body.tool_choice = 'auto'
    // Some OpenAI-compatible stacks treat an absent flag as false and drop
    // all but the first tool call in a turn.
    body.parallel_tool_calls = true
  }

  if (request.maxTokens) body.max_tokens = request.maxTokens
  if (request.temperature !== undefined) body.temperature = request.temperature
  if (request.stopSequences) body.stop = request.stopSequences

  const outputConfig = request.outputConfig as { effort?: string } | undefined
  if (outputConfig?.effort) {
    body.reasoning_effort = outputConfig.effort
  }

  return body
}

// ── OpenAI SSE → DomainStreamEvent ──────────────────────────────────

function openaiFinishReasonToStopReason(
  reason: string | null,
  hadToolCalls: boolean,
): DomainStopReason {
  if (reason === 'length') return 'max_tokens'
  if (hadToolCalls) return 'tool_use'
  return 'end_turn'
}

async function* parseOpenAIStream(
  response: Response,
  modelId: string,
  providerType: ProviderType,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
): AsyncGenerator<DomainStreamEvent> {
  const messageId = `msg_oai_${Date.now()}`

  yield {
    type: 'message_start',
    message: {
      id: messageId,
      type: 'message',
      role: 'assistant',
      content: [],
      model: modelId,
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  }

  let contentBlockIndex = 0
  let outputTokens = 0
  let inputTokens = 0
  let cacheReadInputTokens = 0
  let cacheCreationInputTokens = 0
  let currentTextBlockStarted = false
  let inReasoningBlock = false
  let hadToolCalls = false
  let lastFinishReason: string | null = null
  // Whether the endpoint declared the message finished (a finish_reason
  // chunk or [DONE]). Reader EOF without either is a severed stream, not a
  // clean end — see the check after the read loop.
  let sawTerminal = false
  const toolCallIndexMap = new Map<number, number>()
  let observedReasoningField: 'reasoning_content' | 'reasoning' | undefined
  const observedReasoningDetails: unknown[] = []

  /**
   * Closes a reasoning block, tagging it with the wire field this endpoint
   * uses so the next outbound turn can echo back into the same one.
   */
  function closeReasoningBlock(index: number): DomainStreamEvent {
    const state: OpenAIChatCompletionsProviderState = {}
    if (observedReasoningField) state.field = observedReasoningField
    if (observedReasoningDetails.length > 0) {
      state.details = observedReasoningDetails.splice(0)
    }
    return {
      type: 'content_block_stop',
      index,
      ...(Object.keys(state).length > 0 && {
        providerState: { openaiChatCompletions: state },
      }),
    }
  }

  /**
   * Closes the block at `index`, attaching any opaque reasoning_details that
   * arrived after the reasoning block itself closed. Providers such as
   * llm-proxy intentionally emit reasoning_details after finish_reason (so
   * client-side block indices are already closed); attaching them to the last
   * block preserves the round-trip without minting a trailing zero-text
   * reasoning message.
   */
  function stopBlockEvent(index: number): DomainStreamEvent {
    const state: OpenAIChatCompletionsProviderState = {}
    if (observedReasoningDetails.length > 0) {
      state.details = observedReasoningDetails.splice(0)
    }
    return {
      type: 'content_block_stop',
      index,
      ...(Object.keys(state).length > 0 && {
        providerState: { openaiChatCompletions: state },
      }),
    }
  }

  /**
   * Flush a visible reasoning block. Details accumulated after it closes are
   * left pending and attached to the next block stop instead.
   */
  function* flushPendingReasoning(): Generator<DomainStreamEvent> {
    if (inReasoningBlock) {
      yield closeReasoningBlock(contentBlockIndex)
      contentBlockIndex++
      inReasoningBlock = false
    }
  }

  function* closeOpenBlocks(): Generator<DomainStreamEvent> {
    if (currentTextBlockStarted) {
      yield stopBlockEvent(contentBlockIndex)
      contentBlockIndex++
      currentTextBlockStarted = false
    }
    yield* flushPendingReasoning()
    for (const [, blockIdx] of toolCallIndexMap) {
      yield stopBlockEvent(blockIdx)
    }
    toolCallIndexMap.clear()
    // No visible content block ever opened: keep opaque details round-trippable.
    if (observedReasoningDetails.length > 0) {
      yield {
        type: 'content_block_start',
        index: contentBlockIndex,
        content_block: { type: 'reasoning', text: '' },
      }
      yield closeReasoningBlock(contentBlockIndex)
      contentBlockIndex++
    }
  }

  const reader = response.body?.getReader()
  if (!reader) {
    const normalized = normalizeError(
      { mid_stream: true, cause: new Error('No response body') },
      providerType,
    )
    throw new DomainConnectionError({
      normalized: { ...normalized, kind: 'transport' },
      cause: new Error('No response body'),
    })
  }

  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('event:')) continue
        if (!trimmed.startsWith('data: ')) continue

        const dataStr = trimmed.slice(6)
        if (dataStr === '[DONE]') {
          sawTerminal = true
          continue
        }

        let chunk: Record<string, unknown>
        try {
          chunk = JSON.parse(dataStr)
        } catch {
          continue
        }

        if (chunk.error && typeof chunk.error === 'object') {
          const normalized = normalizeError(
            { body: JSON.stringify({ error: chunk.error }), mid_stream: true },
            providerType,
          )
          throw new DomainTransportError({
            normalized,
            raw: chunk.error,
          })
        }

        if (chunk.usage) {
          const usage = chunk.usage as Record<
            string,
            number | Record<string, number>
          >
          const totalInput = (usage.prompt_tokens as number) ?? inputTokens
          outputTokens = (usage.completion_tokens as number) ?? outputTokens
          const details = usage.prompt_tokens_details as
            | Record<string, number>
            | undefined
          const cached = details?.cached_tokens ?? 0
          // Proxy extension: llm-proxy reports Anthropic cache writes in
          // prompt_tokens_details.cache_creation_tokens while keeping the
          // OpenAI prompt_tokens sum inclusive of them.
          const cacheCreation = details?.cache_creation_tokens ?? 0
          cacheReadInputTokens = cached
          cacheCreationInputTokens = cacheCreation
          inputTokens = Math.max(0, totalInput - cached - cacheCreation)
        }

        const choices = chunk.choices as
          | Array<Record<string, unknown>>
          | undefined
        if (!choices || choices.length === 0) continue
        const choice = choices[0]
        const delta = choice.delta as Record<string, unknown> | undefined
        const finishReason = choice.finish_reason as string | null

        if (delta) {
          // Reasoning content. Whichever field the endpoint used is recorded so
          // the next outbound turn echoes back into that same one.
          const reasoningField =
            typeof delta.reasoning_content === 'string'
              ? ('reasoning_content' as const)
              : typeof delta.reasoning === 'string'
                ? ('reasoning' as const)
                : undefined
          if (reasoningField) {
            observedReasoningField = reasoningField
            const reasoningText = delta[reasoningField] as string
            if (reasoningText.length > 0) {
              if (!inReasoningBlock) {
                yield {
                  type: 'content_block_start',
                  index: contentBlockIndex,
                  content_block: {
                    type: 'reasoning',
                    text: '',
                  },
                }
                inReasoningBlock = true
              }
              yield {
                type: 'content_block_delta',
                index: contentBlockIndex,
                delta: { type: 'thinking_delta', thinking: reasoningText },
              }
            }
          }

          // OpenRouter streams reasoning_details fragments; they are opaque and
          // must go back verbatim, so they accumulate rather than merge.
          if (Array.isArray(delta.reasoning_details)) {
            observedReasoningDetails.push(...delta.reasoning_details)
          }

          if (delta.content) {
            const text = delta.content as string
            if (text.length > 0) {
              yield* flushPendingReasoning()
              if (!currentTextBlockStarted) {
                yield {
                  type: 'content_block_start',
                  index: contentBlockIndex,
                  content_block: { type: 'text', text: '' },
                }
                currentTextBlockStarted = true
              }
              yield {
                type: 'content_block_delta',
                index: contentBlockIndex,
                delta: { type: 'text_delta', text },
              }
            }
          }

          if (delta.tool_calls) {
            const toolCalls = delta.tool_calls as Array<{
              index: number
              id?: string
              type?: string
              function?: { name?: string; arguments?: string }
            }>

            for (const tc of toolCalls) {
              if (currentTextBlockStarted && !toolCallIndexMap.has(tc.index)) {
                yield stopBlockEvent(contentBlockIndex)
                contentBlockIndex++
                currentTextBlockStarted = false
              }
              if (!toolCallIndexMap.has(tc.index)) {
                yield* flushPendingReasoning()
              }

              if (!toolCallIndexMap.has(tc.index)) {
                toolCallIndexMap.set(tc.index, contentBlockIndex)
                hadToolCalls = true
                yield {
                  type: 'content_block_start',
                  index: contentBlockIndex,
                  content_block: {
                    type: 'tool_use',
                    id: tc.id || `toolu_${Date.now()}_${tc.index}`,
                    name: tc.function?.name || '',
                    input: {},
                  },
                }
                // Parallel calls need distinct block indices; reusing one
                // makes the second tool_use clobber the first.
                contentBlockIndex++
              }

              if (tc.function?.arguments) {
                const blockIdx = toolCallIndexMap.get(tc.index)!
                yield {
                  type: 'content_block_delta',
                  index: blockIdx,
                  delta: {
                    type: 'input_json_delta',
                    partial_json: tc.function.arguments,
                  },
                }
              }
            }
          }
        }

        if (finishReason) {
          sawTerminal = true
          lastFinishReason = finishReason
          // Keep the final block open until EOF: llm-proxy sends
          // reasoning_details in a chunk after finish_reason. closeOpenBlocks()
          // after the read loop attaches those details to the last block.
        }
      }
    }
  } catch (error) {
    yield* closeOpenBlocks()

    if (error instanceof DomainTransportError) throw error
    if (error instanceof DomainUserAbortError) throw error

    const normalized = normalizeError(
      { mid_stream: true, cause: error },
      providerType,
    )
    throw new DomainTransportError({ normalized, raw: error })
  }

  yield* closeOpenBlocks()

  // A stream whose body ended without declaring the message finished was
  // severed mid-generation (server closed the connection). Fabricating the
  // terminal events below would hand the caller a normal-looking message
  // whose text stops mid-sentence — and end_turn would make a truncated
  // subagent run look complete. Throw instead: the mid-stream retry path
  // (isRetryableMidStreamError) re-requests, and only an exhausted retry
  // surfaces as an API error.
  if (!sawTerminal) {
    const cause = new Error('Stream ended without finish_reason or [DONE]')
    const normalized = normalizeError({ mid_stream: true, cause }, providerType)
    throw new DomainTransportError({
      normalized: { ...normalized, kind: 'transport' },
      raw: cause,
      cause,
    })
  }

  const usagePayload = {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cache_read_input_tokens: cacheReadInputTokens,
    cache_creation_input_tokens:
      cacheCreationInputTokens > 0 ? cacheCreationInputTokens : null,
  }

  yield {
    type: 'message_delta',
    delta: {
      stop_reason: openaiFinishReasonToStopReason(
        lastFinishReason,
        hadToolCalls,
      ),
      stop_sequence: null,
    },
    usage: usagePayload,
  }

  yield { type: 'message_stop' }
}

// ── Non-streaming response parsing ──────────────────────────────────

function parseOpenAINonStreamingResponse(
  body: Record<string, unknown>,
  modelId: string,
): DomainAssistantContent {
  const messageId = (body.id as string) || `msg_oai_${Date.now()}`
  const choices = (body.choices || []) as Array<Record<string, unknown>>
  const choice = choices[0] || {}
  const msg = (choice.message || {}) as Record<string, unknown>
  const finishReason = (choice.finish_reason as string) || 'stop'

  const content: DomainContentBlock[] = []
  let hadToolCalls = false

  // Record which field carried the reasoning so the next outbound turn echoes
  // back into that same one.
  const reasoningField =
    typeof msg.reasoning_content === 'string'
      ? ('reasoning_content' as const)
      : typeof msg.reasoning === 'string'
        ? ('reasoning' as const)
        : undefined
  const reasoningDetails = Array.isArray(msg.reasoning_details)
    ? msg.reasoning_details
    : undefined

  if (reasoningField || reasoningDetails) {
    const state: OpenAIChatCompletionsProviderState = {}
    if (reasoningField) state.field = reasoningField
    if (reasoningDetails?.length) state.details = reasoningDetails
    content.push({
      type: 'reasoning',
      text: reasoningField ? (msg[reasoningField] as string) : '',
      ...(Object.keys(state).length > 0 && {
        providerState: { openaiChatCompletions: state },
      }),
    })
  }

  if (msg.content && typeof msg.content === 'string') {
    content.push({ type: 'text', text: msg.content })
  }

  if (msg.tool_calls && Array.isArray(msg.tool_calls)) {
    hadToolCalls = true
    for (const tc of msg.tool_calls as Array<{
      id: string
      function: { name: string; arguments: string }
    }>) {
      let input: unknown = {}
      try {
        input = JSON.parse(tc.function.arguments)
      } catch {
        input = {}
      }
      content.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        input,
      })
    }
  }

  const usage = (body.usage || {}) as Record<
    string,
    number | Record<string, number>
  >
  const totalInput = (usage.prompt_tokens as number) || 0
  const outputTokens = (usage.completion_tokens as number) || 0
  const details = usage.prompt_tokens_details as
    | Record<string, number>
    | undefined
  const cached = details?.cached_tokens ?? 0
  const cacheCreation = details?.cache_creation_tokens ?? 0

  return {
    id: messageId,
    type: 'message',
    role: 'assistant',
    content,
    model: modelId,
    stop_reason: openaiFinishReasonToStopReason(
      finishReason === 'stop' ? null : finishReason,
      hadToolCalls,
    ),
    stop_sequence: null,
    usage: {
      input_tokens: Math.max(0, totalInput - cached - cacheCreation),
      output_tokens: outputTokens,
      cache_read_input_tokens: cached,
      cache_creation_input_tokens: cacheCreation > 0 ? cacheCreation : null,
    },
  }
}

// ── Adapter ─────────────────────────────────────────────────────────

export const openaiChatCompletionsAdapter: ProviderAdapter = {
  providerType: 'openai-chat-completions',

  async createStream(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
    onActivity?: () => void,
  ): Promise<DomainStreamingResponse> {
    const { config } = provider
    const fetch = fetchOverride ?? globalThis.fetch
    const authHeaders = await resolveOpenAIChatCompletionsAuthHeaders(config)
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1'
    const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`

    const body = domainRequestToOpenAIBody(request)

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          ...getAdditionalHeaders(provider),
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          // Neutral session id for proxies/backends that key cache affinity.
          'session-id': request.cacheKey ?? getSessionId(),
          ...authHeaders,
        },
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      handleFetchError(
        error,
        signal,
        'openai-chat-completions',
        this.normalizeError,
      )
    }

    await assertOkResponse(
      response,
      'openai-chat-completions',
      this.normalizeError,
    )

    const activeResponse = tapResponseActivity(response, onActivity)
    const stream = parseOpenAIStream(
      activeResponse,
      request.model,
      'openai-chat-completions',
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
    const authHeaders = await resolveOpenAIChatCompletionsAuthHeaders(config)
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1'
    const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`

    const body = domainRequestToOpenAIBody(request)
    body.stream = false
    delete body.stream_options

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          ...getAdditionalHeaders(provider),
          'Content-Type': 'application/json',
          'session-id': request.cacheKey ?? getSessionId(),
          ...authHeaders,
        },
        body: JSON.stringify(body),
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
        'openai-chat-completions',
      )
      throw new DomainConnectionError({
        normalized: { ...normalized, kind: 'transport' },
        cause: error,
      })
    }

    if (!response.ok) {
      const errorText = await response.text()
      const normalized = this.normalizeError(
        {
          status: response.status,
          body: errorText,
          headers: response.headers,
        },
        'openai-chat-completions',
      )
      throw new DomainTransportError({
        normalized,
        status: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        raw: { status: response.status, body: errorText },
      })
    }

    const json = (await response.json()) as Record<string, unknown>
    return {
      message: parseOpenAINonStreamingResponse(json, request.model),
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
    const resolved = getProviderRegistry().getProviderForModel(model)
    if (!resolved || resolved.config.type !== 'openai-chat-completions') {
      return null
    }
    const config = resolved.config
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1'
    const url = resolveTokenCountUrl(
      config.baseUrl,
      options?.endpoint,
      `${baseUrl.replace(/\/$/, '')}/responses/input_tokens`,
    )
    if (!url) return null

    const authHeaders = await resolveOpenAIChatCompletionsAuthHeaders(config)
    const body = buildOpenAIResponsesInputTokensBody({
      model: normalizeModelStringForAPI(model),
      messages,
      tools,
      system: options?.system,
    })
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers: {
        ...getAdditionalHeaders(resolved),
        'Content-Type': 'application/json',
        'session-id': getSessionId(),
        ...authHeaders,
      },
      body: JSON.stringify(body),
    })
    if (TOKEN_COUNT_UNSUPPORTED_STATUSES.has(response.status)) return null
    if (!response.ok) {
      throw new Error(
        `OpenAI token-count endpoint failed: ${response.status} ${await response.text()}`,
      )
    }
    const json = (await response.json()) as { input_tokens?: unknown }
    if (typeof json.input_tokens !== 'number') {
      throw new Error('OpenAI token-count endpoint returned no input_tokens')
    }
    return { inputTokens: json.input_tokens, outputTokens: 0 }
  },

  normalizeError(raw: unknown, providerType: ProviderType): NormalizedApiError {
    const r = (raw ?? {}) as {
      status?: number
      body?: unknown
      headers?: Headers | Record<string, string>
      mid_stream?: boolean
      cause?: unknown
    }
    let code: string | undefined
    let apiErrorType: string | undefined
    let errMessage: string | undefined
    if (r.body) {
      try {
        const parsed =
          typeof r.body === 'string'
            ? (JSON.parse(r.body) as {
                error?: { code?: string; type?: string; message?: string }
              })
            : (r.body as {
                error?: { code?: string; type?: string; message?: string }
              })
        code = parsed?.error?.code
        apiErrorType = parsed?.error?.type
        errMessage = parsed?.error?.message
      } catch {
        // body is not JSON.
      }
    }

    const reclassifyByCode = (base: NormalizedApiError): NormalizedApiError => {
      if (code === 'content_filter') return { ...base, kind: 'content_filter' }
      if (code === 'rate_limit_exceeded' || code === 'insufficient_quota') {
        return { ...base, kind: 'rate_limit' }
      }
      if (code === 'invalid_api_key') return { ...base, kind: 'auth' }
      if (code === 'context_length_exceeded') {
        return { ...base, kind: 'context_overflow' }
      }
      if (
        code === 'invalid_request_error' ||
        apiErrorType === 'invalid_request_error'
      ) {
        return { ...base, kind: 'invalid_request' }
      }
      return base
    }

    if (typeof r.status === 'number') {
      const base = fromHttpStatus(
        r.status,
        errMessage ??
          (typeof r.body === 'string' ? r.body : `HTTP ${r.status}`),
        providerType,
        r.headers,
        raw,
      )
      return reclassifyByCode(base)
    }

    const causeMsg =
      r.cause instanceof Error
        ? r.cause.message
        : String(r.cause ?? 'stream error')
    const base: NormalizedApiError = {
      kind: 'transport',
      message: errMessage ?? causeMsg,
      providerType,
      raw,
    }
    return reclassifyByCode(base)
  },
}
