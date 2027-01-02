/**
 * AWS Bedrock (Converse) adapter.
 *
 * Implements native domain transport: converts DomainMessageRequest → Bedrock
 * Converse JSON, signs with SigV4, makes the HTTP request directly, parses
 * AWS EventStream binary frames, and yields DomainStreamEvents — no Anthropic
 * SDK intermediary.
 *
 * Token counting uses `CountTokensCommand` directly.
 */
import { Sha256 } from '@aws-crypto/sha256-js'

import {
  applyAnthropicRequestFeatures,
  describeAnthropicCacheFeatures,
} from './anthropicFeatures.js'
import {
  CountTokensCommand,
  type CountTokensCommandInput,
} from '@aws-sdk/client-bedrock-runtime'
import { SignatureV4 } from '@smithy/signature-v4'
import {
  getAdditionalHeaders,
  hasThinkingBlocks,
  TOKEN_COUNT_MAX_TOKENS,
  TOKEN_COUNT_THINKING_BUDGET,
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
import { logError } from '../../../utils/log.js'
import {
  createBedrockRuntimeClient,
  getInferenceProfileBackingModel,
  isFoundationModel,
} from '../../../utils/model/bedrock.js'
import {
  fromHttpStatus,
  type NormalizedApiError,
} from '../../../utils/normalizedError.js'
import { jsonStringify } from '../../../utils/slowOperations.js'
import { domainMessagesToAnthropicWire } from './anthropic-wire-body.js'
import { normalizeModelStringForAPI } from '../../../utils/model/model.js'
import { VERTEX_COUNT_TOKENS_ALLOWED_BETAS } from '../../../constants/betas.js'
import type {
  DomainMessageRequest,
  DomainMessageResponse,
  DomainStreamingResponse,
  DomainMessageParam,
  DomainToolDefinition,
} from '../domain-transport.js'
import type {
  DomainAssistantContent,
  DomainCacheControl,
  DomainContentBlock,
  DomainReasoningBlock,
  DomainRedactedReasoningBlock,
  DomainStreamEvent,
  DomainStopReason,
} from '../../../types/domain.js'
import {
  DomainTransportError,
  DomainConnectionError,
  DomainUserAbortError,
} from '../domain-errors.js'
import { refreshAndGetAwsCredentials } from '../../../utils/auth.js'
import { resolveBearerToken } from './authResolution.js'
import {
  assertOkResponse,
  assertResponseBody,
  handleFetchError,
  makeStreamingResponse,
  tapResponseActivity,
} from './native-fetch-helpers.js'

// ── AWS credentials ────────────────────────────────────────────────

interface AwsCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

interface BedrockAuth {
  /** Send as `Authorization: Bearer` as-is (proxy-managed upstream auth). */
  bearerToken?: string
  /** Native AWS credentials to SigV4-sign the request with. */
  credentials?: AwsCredentials
}

async function resolveBedrockAuth(
  config: ProviderConfig,
): Promise<BedrockAuth> {
  const auth = config.auth
  switch (auth?.active) {
    case 'bearer': {
      const token =
        resolveBearerToken(auth) || process.env.AWS_BEARER_TOKEN_BEDROCK
      if (token) return { bearerToken: token }
      throw new DomainConnectionError({
        normalized: {
          kind: 'auth',
          message:
            'auth.active is "bearer" but no bearer token is configured (set auth.bearer.token or AWS_BEARER_TOKEN_BEDROCK)',
          providerType: 'bedrock-converse',
          raw: null,
        },
        cause: new Error('Missing Bedrock bearer token'),
      })
    }
    case 'aws': {
      const creds = await refreshAndGetAwsCredentials()
      if (creds) {
        return {
          credentials: {
            accessKeyId: creds.accessKeyId,
            secretAccessKey: creds.secretAccessKey,
            sessionToken: creds.sessionToken,
          },
        }
      }
      throw new DomainConnectionError({
        normalized: {
          kind: 'auth',
          message: 'auth.active is "aws" but no AWS credentials are available',
          providerType: 'bedrock-converse',
          raw: null,
        },
        cause: new Error('Missing AWS credentials'),
      })
    }
    default:
      throw new DomainConnectionError({
        normalized: {
          kind: 'auth',
          message:
            'No Bedrock credentials resolved (set auth.active to "bearer" for proxy-managed auth, or "aws" for local AWS credentials)',
          providerType: 'bedrock-converse',
          raw: null,
        },
        cause: new Error('Failed to resolve Bedrock auth'),
      })
  }
}

// ── SigV4 signing ──────────────────────────────────────────────────

async function signRequest(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string,
  region: string,
  credentials: AwsCredentials,
): Promise<Record<string, string>> {
  const parsedUrl = new URL(url)

  const signer = new SignatureV4({
    service: 'bedrock',
    region,
    credentials: {
      accessKeyId: credentials.accessKeyId,
      secretAccessKey: credentials.secretAccessKey,
      sessionToken: credentials.sessionToken,
    },
    sha256: Sha256,
  })

  const signableHeaders: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if (lower !== 'host') {
      signableHeaders[lower] = v
    }
  }

  const signed = await signer.sign({
    method,
    protocol: parsedUrl.protocol,
    hostname: parsedUrl.hostname,
    port: parsedUrl.port ? parseInt(parsedUrl.port) : undefined,
    path: parsedUrl.pathname + parsedUrl.search,
    headers: {
      host: parsedUrl.host,
      ...signableHeaders,
    },
    body,
  })

  return signed.headers as Record<string, string>
}

// ── AWS EventStream binary parsing ─────────────────────────────────

function parseEventStreamMessage(buffer: Uint8Array): {
  headers: Record<string, string>
  payload: Uint8Array
} | null {
  if (buffer.length < 16) return null

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const totalLength = view.getUint32(0)
  const headersLength = view.getUint32(4)

  if (buffer.length < totalLength) return null

  const headers: Record<string, string> = {}
  let offset = 12
  const headersEnd = 12 + headersLength

  while (offset < headersEnd) {
    const nameLen = buffer[offset]!
    offset += 1
    const name = new TextDecoder().decode(
      buffer.slice(offset, offset + nameLen),
    )
    offset += nameLen

    const headerType = buffer[offset]!
    offset += 1

    if (headerType === 7) {
      const valueLen = view.getUint16(offset)
      offset += 2
      const value = new TextDecoder().decode(
        buffer.slice(offset, offset + valueLen),
      )
      offset += valueLen
      headers[name] = value
    } else {
      break
    }
  }

  const payloadStart = 12 + headersLength
  const payloadEnd = totalLength - 4
  const payload = buffer.slice(payloadStart, payloadEnd)

  return { headers, payload }
}

/**
 * `redactedContent` is base64 on the REST wire, which is what this adapter
 * sees because it signs and fetches directly rather than going through the AWS
 * SDK. The byte-array forms are handled anyway so a future SDK path can't
 * silently double-encode.
 */
function decodeRedactedContent(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined
  if (value instanceof Uint8Array) {
    return value.length > 0 ? Buffer.from(value).toString('base64') : undefined
  }
  if (Array.isArray(value)) {
    return value.length > 0
      ? Buffer.from(value as number[]).toString('base64')
      : undefined
  }
  return undefined
}

/**
 * Concatenating independently-padded base64 strings corrupts the bytes, so
 * fragments are decoded and rejoined before re-encoding.
 */
function joinBase64(fragments: string[] | undefined): string | undefined {
  if (!fragments || fragments.length === 0) return undefined
  if (fragments.length === 1) return fragments[0]
  return Buffer.concat(
    fragments.map(fragment => Buffer.from(fragment, 'base64')),
  ).toString('base64')
}

// ── Domain → Bedrock Converse request translation ──────────────────

function translateDomainContentBlock(
  block: DomainContentBlock | { type: string; [key: string]: unknown },
): Record<string, unknown> | null {
  switch (block.type) {
    case 'text':
      return { text: (block as { text: string }).text || '' }

    case 'tool_use': {
      const tb = block as { id: string; name: string; input: unknown }
      return {
        toolUse: {
          toolUseId: tb.id,
          name: tb.name,
          input: tb.input || {},
        },
      }
    }

    case 'tool_result': {
      const tr = block as unknown as {
        tool_use_id: string
        content?:
          | string
          | Array<{
              type: string
              text?: string
              source?: Record<string, string>
            }>
      }
      const resultContent: Array<Record<string, unknown>> = []
      if (typeof tr.content === 'string') {
        resultContent.push({ text: tr.content })
      } else if (Array.isArray(tr.content)) {
        for (const inner of tr.content) {
          if (inner.type === 'text' && typeof inner.text === 'string') {
            resultContent.push({ text: inner.text })
          } else if (inner.type === 'image') {
            const src = inner.source as Record<string, string> | undefined
            if (src?.type === 'base64' && src.media_type && src.data) {
              const format = src.media_type.split('/')[1] || 'png'
              resultContent.push({
                image: {
                  format,
                  source: { bytes: src.data },
                },
              })
            }
          } else {
            resultContent.push({ json: inner })
          }
        }
      }
      if (resultContent.length === 0) {
        resultContent.push({ text: '' })
      }
      return {
        toolResult: {
          toolUseId: tr.tool_use_id,
          content: resultContent,
        },
      }
    }

    case 'image': {
      const src = (block as unknown as { source: Record<string, string> })
        .source
      if (src?.type === 'base64' && src.media_type && src.data) {
        const format = src.media_type.split('/')[1] || 'png'
        return {
          image: {
            format,
            source: { bytes: src.data },
          },
        }
      }
      return null
    }

    // Signed reasoning must go back verbatim and in position once thinking is
    // enabled, or Converse rejects the assistant turn. Blocks whose signature
    // never arrived are dropped upstream by stripForeignReasoningBlocks.
    case 'reasoning': {
      const rb = block as DomainReasoningBlock
      const signature = rb.providerState?.bedrockConverse?.signature
      if (!signature) return null
      return {
        reasoningContent: {
          reasoningText: { text: rb.text ?? '', signature },
        },
      }
    }

    case 'redacted_reasoning': {
      const rb = block as DomainRedactedReasoningBlock
      const redacted = rb.providerState?.bedrockConverse?.redactedContent
      if (!redacted) return null
      return { reasoningContent: { redactedContent: redacted } }
    }

    default:
      return null
  }
}

/**
 * Converse expresses a cache breakpoint as a standalone `cachePoint` entry in
 * `system[]`, `toolConfig.tools[]` or `messages[].content[]`, rather than as a
 * field on the block it follows. `ttl` is omitted for the 5m default.
 */
function toCachePoint(
  cacheControl: DomainCacheControl | undefined,
): Record<string, unknown> | null {
  if (!cacheControl) return null
  const ttl = (cacheControl as { ttl?: string }).ttl
  return { cachePoint: { type: 'default', ...(ttl ? { ttl } : {}) } }
}

function domainMessagesToConverse(
  messages: DomainMessageParam[],
): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = []

  for (const msg of messages) {
    const content: Array<Record<string, unknown>> = []
    let pendingCachePoint: Record<string, unknown> | null = null
    for (const block of msg.content) {
      const translated = translateDomainContentBlock(block)
      if (translated) {
        content.push(translated)
      }
      // Carried to the end of the message: a cache point must follow the
      // content it covers, and a marked block can translate to null.
      const cachePoint = toCachePoint(
        (block as { cache_control?: DomainCacheControl }).cache_control,
      )
      if (cachePoint) {
        pendingCachePoint = cachePoint
      }
    }
    if (content.length > 0) {
      if (pendingCachePoint) {
        content.push(pendingCachePoint)
      }
      result.push({ role: msg.role, content })
    }
  }

  return result
}

function domainToolsToConverse(
  tools: DomainToolDefinition[],
  toolChoice?: DomainMessageRequest['toolChoice'],
): Record<string, unknown> {
  const toolEntries: Array<Record<string, unknown>> = []
  for (const tool of tools) {
    toolEntries.push({
      toolSpec: {
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        inputSchema: {
          json: tool.input_schema || { type: 'object', properties: {} },
        },
      },
    })
    const cachePoint = toCachePoint(tool.cache_control)
    if (cachePoint) {
      toolEntries.push(cachePoint)
    }
  }

  const toolConfig: Record<string, unknown> = { tools: toolEntries }

  if (toolChoice) {
    if (toolChoice.type === 'auto') {
      toolConfig.toolChoice = { auto: {} }
    } else if (toolChoice.type === 'any') {
      toolConfig.toolChoice = { any: {} }
    } else if (toolChoice.type === 'tool') {
      toolConfig.toolChoice = { tool: { name: toolChoice.name } }
    }
  }

  return toolConfig
}

function domainRequestToConverseBody(
  request: DomainMessageRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {}

  if (request.system && request.system.length > 0) {
    const systemBlocks: Array<Record<string, unknown>> = []
    for (const block of request.system) {
      if (block.type === 'text' && typeof block.text === 'string') {
        systemBlocks.push({ text: block.text })
        const cachePoint = toCachePoint(block.cache_control)
        if (cachePoint) {
          systemBlocks.push(cachePoint)
        }
      }
    }
    if (systemBlocks.length > 0) {
      body.system = systemBlocks
    }
  }

  body.messages = domainMessagesToConverse(request.messages)

  if (request.tools && request.tools.length > 0) {
    body.toolConfig = domainToolsToConverse(request.tools, request.toolChoice)
  }

  const inferenceConfig: Record<string, unknown> = {}
  if (request.maxTokens) inferenceConfig.maxTokens = request.maxTokens
  if (request.temperature !== undefined)
    inferenceConfig.temperature = request.temperature
  if (request.stopSequences)
    inferenceConfig.stopSequences = request.stopSequences
  if (Object.keys(inferenceConfig).length > 0) {
    body.inferenceConfig = inferenceConfig
  }

  // Converse has no first-class slot for Anthropic-specific parameters, so
  // thinking and effort ride in `additionalModelRequestFields` under
  // Anthropic's snake_case names rather than Converse's camelCase. Betas
  // arrive already folded into extraBody as `anthropic_beta` by the
  // `betasInBody` path, which is also what restricts them to the identifiers
  // Converse accepts — the header-only betas would 400 here.
  const additionalModelRequestFields: Record<string, unknown> = {
    ...request.extraBody,
  }

  if (request.thinking) {
    if (request.thinking.type === 'enabled') {
      additionalModelRequestFields.thinking = {
        type: 'enabled',
        budget_tokens: request.thinking.budgetTokens,
      }
    } else if (request.thinking.type === 'adaptive') {
      // Adaptive thinking takes no budget; effort travels in output_config.
      additionalModelRequestFields.thinking = { type: 'adaptive' }
    }
  }

  if (request.outputConfig) {
    additionalModelRequestFields.output_config = request.outputConfig
  }

  if (Object.keys(additionalModelRequestFields).length > 0) {
    body.additionalModelRequestFields = additionalModelRequestFields
  }

  return body
}

// ── Bedrock EventStream → DomainStreamEvent ────────────────────────

async function* parseBedrockEventStream(
  eventStreamBody: ReadableStream<Uint8Array>,
  modelId: string,
  providerType: ProviderType,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
): AsyncGenerator<DomainStreamEvent> {
  const messageId = `msg_converse_${Date.now()}`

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

  let inputTokens = 0
  let outputTokens = 0
  let cacheReadInputTokens = 0
  let cacheWriteInputTokens = 0
  let stopReason: string | null = null

  // Per-index block state. Text and reasoning blocks are opened on their first
  // delta, and a reasoning block's signature/redacted fragments accumulate
  // here until contentBlockStop hands them to the domain layer.
  const openBlocks = new Map<
    number,
    {
      kind: 'text' | 'reasoning' | 'redacted_reasoning' | 'tool_use'
      signature?: string
      redactedFragments?: string[]
    }
  >()

  const reader = eventStreamBody.getReader()
  let buffer = new Uint8Array(0)

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      const newBuffer = new Uint8Array(buffer.length + value.length)
      newBuffer.set(buffer)
      newBuffer.set(value, buffer.length)
      buffer = newBuffer

      while (buffer.length >= 12) {
        const view = new DataView(
          buffer.buffer,
          buffer.byteOffset,
          buffer.byteLength,
        )
        const totalLength = view.getUint32(0)

        if (buffer.length < totalLength) break

        const messageBytes = buffer.slice(0, totalLength)
        buffer = buffer.slice(totalLength)

        const message = parseEventStreamMessage(messageBytes)
        if (!message) continue

        const messageType = message.headers[':message-type']
        const eventType = message.headers[':event-type']

        if (messageType === 'exception') {
          const errorText = new TextDecoder().decode(message.payload)
          let exceptionType = message.headers[':exception-type']
          if (!exceptionType) {
            try {
              const parsed = JSON.parse(errorText) as { __type?: string }
              if (parsed?.__type) {
                const hash = parsed.__type.lastIndexOf('#')
                exceptionType =
                  hash >= 0 ? parsed.__type.slice(hash + 1) : parsed.__type
              }
            } catch {}
          }
          const normalized = normalizeError(
            { exceptionType, body: errorText, mid_stream: true },
            providerType,
          )
          throw new DomainTransportError({
            normalized,
            raw: { exceptionType, body: errorText },
          })
        }

        if (messageType !== 'event') continue

        let eventPayload: Record<string, unknown>
        try {
          const payloadJson = JSON.parse(
            new TextDecoder().decode(message.payload),
          )
          if (payloadJson.bytes) {
            const decoded = atob(payloadJson.bytes)
            eventPayload = JSON.parse(decoded)
          } else {
            eventPayload = payloadJson
          }
        } catch {
          continue
        }

        switch (eventType) {
          case 'messageStart':
            break

          case 'contentBlockStart': {
            const index = eventPayload.contentBlockIndex as number
            const start = eventPayload.start as Record<string, unknown>

            // ContentBlockStart only ever carries a toolUse member. Text and
            // reasoning blocks are identified by their first delta, so they
            // are opened lazily below rather than guessed at here.
            if (start?.toolUse) {
              const toolUse = start.toolUse as Record<string, unknown>
              openBlocks.set(index, { kind: 'tool_use' })
              yield {
                type: 'content_block_start',
                index,
                content_block: {
                  type: 'tool_use',
                  id: (toolUse.toolUseId as string) || `toolu_${Date.now()}`,
                  name: (toolUse.name as string) || '',
                  input: {},
                },
              }
            }
            break
          }

          case 'contentBlockDelta': {
            const index = eventPayload.contentBlockIndex as number
            const delta = eventPayload.delta as Record<string, unknown>

            if (delta?.text !== undefined) {
              if (!openBlocks.has(index)) {
                openBlocks.set(index, { kind: 'text' })
                yield {
                  type: 'content_block_start',
                  index,
                  content_block: { type: 'text', text: '' },
                }
              }
              yield {
                type: 'content_block_delta',
                index,
                delta: {
                  type: 'text_delta',
                  text: delta.text as string,
                },
              }
            } else if (delta?.toolUse) {
              const toolUse = delta.toolUse as Record<string, unknown>
              yield {
                type: 'content_block_delta',
                index,
                delta: {
                  type: 'input_json_delta',
                  partial_json:
                    typeof toolUse.input === 'string'
                      ? toolUse.input
                      : JSON.stringify(toolUse.input),
                },
              }
            } else if (delta?.reasoningContent) {
              const reasoning = delta.reasoningContent as Record<
                string,
                unknown
              >
              const redactedFragment = decodeRedactedContent(
                reasoning.redactedContent,
              )

              let state = openBlocks.get(index)
              if (!state) {
                // Whichever member arrives first decides the block type: a
                // redacted block only ever carries redactedContent.
                const kind = redactedFragment
                  ? ('redacted_reasoning' as const)
                  : ('reasoning' as const)
                state = { kind }
                openBlocks.set(index, state)
                yield {
                  type: 'content_block_start',
                  index,
                  content_block:
                    kind === 'redacted_reasoning'
                      ? { type: 'redacted_reasoning' }
                      : { type: 'reasoning', text: '' },
                }
              }

              // A ReasoningContentBlockDelta is a union: each one carries
              // exactly one of text, signature, or redactedContent. AWS does
              // not promise the signature arrives in a single delta, so
              // fragments accumulate rather than overwrite.
              if (typeof reasoning.text === 'string' && reasoning.text) {
                yield {
                  type: 'content_block_delta',
                  index,
                  delta: {
                    type: 'thinking_delta',
                    thinking: reasoning.text,
                  },
                }
              } else if (typeof reasoning.signature === 'string') {
                state.signature = (state.signature ?? '') + reasoning.signature
              } else if (redactedFragment) {
                ;(state.redactedFragments ??= []).push(redactedFragment)
              }
            }
            break
          }

          case 'contentBlockStop': {
            const index = eventPayload.contentBlockIndex as number
            const state = openBlocks.get(index)
            // A block that produced no deltas was never opened downstream, so
            // closing it would be a stop for a block that does not exist.
            if (!state) break
            openBlocks.delete(index)

            const bedrockConverse: Record<string, string> = {}
            if (state.signature) bedrockConverse.signature = state.signature
            const redactedContent = joinBase64(state.redactedFragments)
            if (redactedContent) {
              bedrockConverse.redactedContent = redactedContent
            }

            yield {
              type: 'content_block_stop',
              index,
              ...(Object.keys(bedrockConverse).length > 0 && {
                providerState: { bedrockConverse },
              }),
            }
            break
          }

          case 'messageStop': {
            stopReason = (eventPayload.stopReason as string) || 'end_turn'
            break
          }

          case 'metadata': {
            const usage = eventPayload.usage as
              | Record<string, number>
              | undefined
            if (usage) {
              const totalInput = usage.inputTokens ?? 0
              outputTokens = usage.outputTokens ?? outputTokens
              const cached = usage.cacheReadInputTokens ?? 0
              const written = usage.cacheWriteInputTokens ?? 0
              cacheReadInputTokens = cached
              cacheWriteInputTokens = written
              inputTokens = totalInput - cached - written
            }
            break
          }

          default:
            break
        }
      }
    }
  } catch (error) {
    if (error instanceof DomainTransportError) throw error
    if (error instanceof DomainUserAbortError) throw error

    const normalized = normalizeError(
      { mid_stream: true, cause: error },
      providerType,
    )
    throw new DomainTransportError({ normalized, raw: error })
  }

  yield {
    type: 'message_delta',
    delta: {
      stop_reason: (stopReason || 'end_turn') as DomainStopReason,
      stop_sequence: null,
    },
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_input_tokens: cacheReadInputTokens,
      cache_creation_input_tokens: cacheWriteInputTokens,
    },
  }

  yield { type: 'message_stop' }
}

// ── Non-streaming response parsing ─────────────────────────────────

function parseConverseNonStreamingResponse(
  body: Record<string, unknown>,
  modelId: string,
): DomainAssistantContent {
  const output = body.output as Record<string, unknown> | undefined
  const outputMessage = output?.message as Record<string, unknown> | undefined
  const rawContent = (outputMessage?.content || []) as Array<
    Record<string, unknown>
  >
  const rawStopReason = (body.stopReason as string) || 'end_turn'
  const usage = body.usage as Record<string, number> | undefined

  const content: DomainContentBlock[] = []
  for (const block of rawContent) {
    if (block.text !== undefined) {
      content.push({ type: 'text', text: block.text as string })
    } else if (block.toolUse) {
      const toolUse = block.toolUse as Record<string, unknown>
      content.push({
        type: 'tool_use',
        id: toolUse.toolUseId as string,
        name: toolUse.name as string,
        input: toolUse.input || {},
      })
    } else if (block.reasoningContent) {
      // ReasoningContentBlock is a union: reasoningText xor redactedContent.
      const reasoning = block.reasoningContent as Record<string, unknown>
      const redactedContent = decodeRedactedContent(reasoning.redactedContent)
      if (redactedContent) {
        content.push({
          type: 'redacted_reasoning',
          providerState: { bedrockConverse: { redactedContent } },
        })
        continue
      }

      const reasoningText = reasoning.reasoningText as
        | Record<string, unknown>
        | undefined
      const text =
        typeof reasoningText?.text === 'string' ? reasoningText.text : ''
      const signature =
        typeof reasoningText?.signature === 'string'
          ? reasoningText.signature
          : undefined
      content.push({
        type: 'reasoning',
        text,
        ...(signature && {
          providerState: { bedrockConverse: { signature } },
        }),
      })
    }
  }

  return {
    id: `msg_converse_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    content,
    model: modelId,
    stop_reason: rawStopReason as DomainStopReason,
    stop_sequence: null,
    usage: {
      input_tokens:
        (usage?.inputTokens ?? 0) -
        (usage?.cacheReadInputTokens ?? 0) -
        (usage?.cacheWriteInputTokens ?? 0),
      output_tokens: usage?.outputTokens ?? 0,
      cache_read_input_tokens: usage?.cacheReadInputTokens ?? 0,
      cache_creation_input_tokens: usage?.cacheWriteInputTokens ?? 0,
    },
  }
}

// ── Token counting via Bedrock CountTokensCommand ─────────────────

async function countTokensViaBedrock({
  model,
  messages,
  tools,
  betas,
  containsThinking,
  system,
}: {
  model: string
  messages: TokenCountMessageParam[]
  tools: TokenCountToolParam[]
  betas: string[]
  containsThinking: boolean
  system?: string
}): Promise<number | null> {
  const client = await createBedrockRuntimeClient()
  const modelId = isFoundationModel(model)
    ? model
    : await getInferenceProfileBackingModel(model)
  if (!modelId) {
    return null
  }

  const requestBody = {
    anthropic_version: 'bedrock-2023-05-31',
    messages:
      messages.length > 0 ? messages : [{ role: 'user', content: 'foo' }],
    max_tokens: containsThinking ? TOKEN_COUNT_MAX_TOKENS : 1,
    ...(system && { system }),
    ...(tools.length > 0 && { tools }),
    ...(betas.length > 0 && { anthropic_beta: betas }),
    ...(containsThinking && {
      thinking: {
        type: 'enabled',
        budget_tokens: TOKEN_COUNT_THINKING_BUDGET,
      },
    }),
  }

  const input: CountTokensCommandInput = {
    modelId,
    input: {
      invokeModel: {
        body: new TextEncoder().encode(jsonStringify(requestBody)),
      },
    },
  }
  const response = await client.send(new CountTokensCommand(input))
  if (typeof response.inputTokens !== 'number') {
    throw new Error('Bedrock CountTokensCommand returned no inputTokens')
  }
  return response.inputTokens
}

// ── Adapter ────────────────────────────────────────────────────────

// Bedrock rejects an assistant turn whose signed blocks were edited or
// reordered — removing an intervening toolUse alone breaks the conversation.
// Converse also rejects header-only claude-code-* betas: only documented
// Converse beta identifiers may travel in the body.
export const bedrockAdapter: ProviderAdapter = {
  providerType: 'bedrock-converse',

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
    const region = config.auth?.aws?.region || 'us-east-1'
    const baseUrl =
      config.baseUrl || `https://bedrock-runtime.${region}.amazonaws.com`

    const converseBody = domainRequestToConverseBody(request)
    const encodedModel = encodeURIComponent(request.model)
    const converseUrl = `${baseUrl.replace(/\/$/, '')}/model/${encodedModel}/converse-stream`
    const bodyStr = JSON.stringify(converseBody)

    const requestHeaders: Record<string, string> = {
      ...getAdditionalHeaders(provider),
      'Content-Type': 'application/json',
      Accept: 'application/vnd.amazon.eventstream',
    }

    const bedrockAuth = await resolveBedrockAuth(config)
    if (bedrockAuth.bearerToken) {
      requestHeaders['Authorization'] = `Bearer ${bedrockAuth.bearerToken}`
    } else if (bedrockAuth.credentials) {
      const signedHeaders = await signRequest(
        converseUrl,
        'POST',
        requestHeaders,
        bodyStr,
        region,
        bedrockAuth.credentials,
      )
      Object.assign(requestHeaders, signedHeaders)
    }

    let response: Response
    try {
      response = await fetch(converseUrl, {
        method: 'POST',
        headers: requestHeaders,
        body: bodyStr,
        signal,
      })
    } catch (error) {
      handleFetchError(error, signal, 'bedrock-converse', this.normalizeError)
    }

    await assertOkResponse(response, 'bedrock-converse', this.normalizeError)

    const activeResponse = tapResponseActivity(response, onActivity)
    const responseBody = assertResponseBody(activeResponse, 'bedrock-converse')

    const stream = parseBedrockEventStream(
      responseBody,
      request.model,
      'bedrock-converse',
      this.normalizeError,
    )

    return makeStreamingResponse({
      response: activeResponse,
      stream,
      requestIdHeader: 'x-amzn-requestid',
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
    const region = config.auth?.aws?.region || 'us-east-1'
    const baseUrl =
      config.baseUrl || `https://bedrock-runtime.${region}.amazonaws.com`

    const converseBody = domainRequestToConverseBody(request)
    const encodedModel = encodeURIComponent(request.model)
    const converseUrl = `${baseUrl.replace(/\/$/, '')}/model/${encodedModel}/converse`
    const bodyStr = JSON.stringify(converseBody)

    const requestHeaders: Record<string, string> = {
      ...getAdditionalHeaders(provider),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }

    const bedrockAuth = await resolveBedrockAuth(config)
    if (bedrockAuth.bearerToken) {
      requestHeaders['Authorization'] = `Bearer ${bedrockAuth.bearerToken}`
    } else if (bedrockAuth.credentials) {
      const signedHeaders = await signRequest(
        converseUrl,
        'POST',
        requestHeaders,
        bodyStr,
        region,
        bedrockAuth.credentials,
      )
      Object.assign(requestHeaders, signedHeaders)
    }

    let response: Response
    try {
      response = await fetch(converseUrl, {
        method: 'POST',
        headers: requestHeaders,
        body: bodyStr,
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
        'bedrock-converse',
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
        'bedrock-converse',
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
      message: parseConverseNonStreamingResponse(json, request.model),
      requestId: response.headers.get('x-amzn-requestid') ?? undefined,
      responseHeaders: Object.fromEntries(response.headers.entries()),
    }
  },

  async countTokens(
    messages: TokenCountMessageParam[],
    tools: TokenCountToolParam[],
    model: string,
    options?: { system?: string; betas?: string[]; endpoint?: string },
  ): Promise<TokenBreakdown | null> {
    const wireMessages = domainMessagesToAnthropicWire(messages)
    const inputTokens = await countTokensViaBedrock({
      model: normalizeModelStringForAPI(model),
      messages: wireMessages,
      tools,
      betas: (options?.betas ?? []).filter(b =>
        VERTEX_COUNT_TOKENS_ALLOWED_BETAS.has(b),
      ),
      containsThinking: hasThinkingBlocks(wireMessages),
      system: options?.system,
    })
    if (inputTokens == null) return null
    return { inputTokens, outputTokens: 0 }
  },

  normalizeError(raw: unknown, providerType: ProviderType): NormalizedApiError {
    const r = (raw ?? {}) as {
      status?: number
      body?: unknown
      headers?: Headers | Record<string, string>
      mid_stream?: boolean
      cause?: unknown
      exceptionType?: string
    }
    if (r.exceptionType) {
      const kind =
        r.exceptionType === 'ThrottlingException'
          ? 'rate_limit'
          : r.exceptionType === 'ServiceUnavailableException'
            ? 'overloaded'
            : r.exceptionType === 'AccessDeniedException'
              ? 'auth'
              : r.exceptionType === 'ValidationException'
                ? 'invalid_request'
                : r.exceptionType === 'ModelErrorException' ||
                    r.exceptionType === 'ModelStreamErrorException' ||
                    r.exceptionType === 'InternalServerException'
                  ? 'server'
                  : 'unknown'
      const message =
        typeof r.body === 'string'
          ? r.body
          : r.cause instanceof Error
            ? r.cause.message
            : r.exceptionType
      return { kind, message, providerType, raw }
    }

    let errMessage: string | undefined
    if (r.body) {
      try {
        const parsed =
          typeof r.body === 'string'
            ? (JSON.parse(r.body) as { message?: string; Message?: string })
            : (r.body as { message?: string; Message?: string })
        errMessage = parsed?.message ?? parsed?.Message
      } catch {
        if (typeof r.body === 'string') errMessage = r.body
      }
    }

    if (typeof r.status === 'number') {
      return fromHttpStatus(
        r.status,
        errMessage ?? `HTTP ${r.status}`,
        providerType,
        r.headers,
        raw,
      )
    }

    const causeMsg =
      r.cause instanceof Error
        ? r.cause.message
        : String(r.cause ?? 'stream error')
    return {
      kind: 'transport',
      message: errMessage ?? causeMsg,
      providerType,
      raw,
    }
  },
}
