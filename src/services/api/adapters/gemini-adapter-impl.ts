/**
 * Gemini (Vertex AI and Gemini Developer API generateContent) adapter.
 *
 * Implements native domain transport: converts DomainMessageRequest → Gemini
 * generateContent JSON, makes the HTTP request directly, parses Gemini SSE
 * events, and yields DomainStreamEvents — no Anthropic SDK intermediary.
 *
 * Uses Gemini's native `:countTokens` REST endpoint for token counting.
 *
 * Returns null when the endpoint is definitively unavailable; transient
 * failures throw so the caller can cool down and fall back to the
 * calibrated universal estimator.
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
import type { ProviderType } from '../../../utils/settings/types.js'
import {
  fromHttpStatus,
  type NormalizedApiError,
} from '../../../utils/normalizedError.js'
import {
  getProviderRegistry,
  type ResolvedProvider,
} from '../../../utils/model/providerRegistry.js'
import { normalizeModelStringForAPI } from '../../../utils/model/modelResolution.js'
import { SKIP_THOUGHT_SIGNATURE_VALIDATOR } from './gemini-thought-signature.js'
import {
  type GoogleAuthResult,
  resolveGoogleAccessToken,
  requireGoogleAccessToken,
} from './googleAuth.js'
import {
  resolveTokenCountUrl,
  TOKEN_COUNT_UNSUPPORTED_STATUSES,
} from '../adapter.js'
import type {
  DomainMessageRequest,
  DomainMessageResponse,
  DomainStreamingResponse,
  DomainMessageParam,
  DomainToolDefinition,
} from '../domain-transport.js'
import type {
  DomainAssistantContent,
  DomainContentBlock,
  ProviderState,
  DomainStreamEvent,
  DomainStopReason,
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

/**
 * Translate Anthropic messages into the Gemini `contents` array shape —
 * the minimum needed for `:countTokens` (which ignores tool schemas for the
 * most part but does count the messages + system prompt).
 */
function translateToGeminiContents(
  messages: TokenCountMessageParam[],
): Array<{ role: string; parts: Array<Record<string, unknown>> }> {
  const out: Array<{ role: string; parts: Array<Record<string, unknown>> }> = []
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user'
    const parts: Array<Record<string, unknown>> = []
    if (typeof m.content === 'string') {
      parts.push({ text: m.content })
    } else if (Array.isArray(m.content)) {
      for (const block of m.content) {
        if (block.type === 'text') {
          parts.push({ text: String(block.text ?? '') })
        } else if (block.type === 'reasoning') {
          parts.push({ text: String(block.text ?? '') })
        } else if (block.type === 'image') {
          const source = block.source as
            | { type?: string; media_type?: string; data?: string }
            | undefined
          if (source?.type === 'base64' && source.data) {
            parts.push({
              inlineData: {
                mimeType: source.media_type ?? 'image/png',
                data: source.data,
              },
            })
          }
        } else if (block.type === 'tool_use') {
          parts.push({
            text: `${String(block.name ?? '')}(${JSON.stringify(block.input ?? {})})`,
          })
        } else if (block.type === 'tool_result') {
          const content = block.content
          if (typeof content === 'string') parts.push({ text: content })
          else if (Array.isArray(content)) {
            for (const c of content) {
              if (c && typeof c === 'object' && 'text' in c) {
                parts.push({
                  text: String(c.text ?? ''),
                })
              }
            }
          }
        }
      }
    }
    if (parts.length > 0) out.push({ role, parts })
  }
  return out
}

interface GeminiPart {
  text?: string
  functionCall?: { name: string; args: Record<string, unknown> }
  functionResponse?: {
    name: string
    response: { content: unknown }
  }
  inlineData?: { mimeType: string; data: string }
  /** Marks a thought summary; only present when includeThoughts is set. */
  thought?: boolean
  /**
   * Opaque base64 signature over the model's reasoning. It is metadata on the
   * whole Part, so it can ride on a text or functionCall part and not just a
   * thought one, and it must be echoed back verbatim.
   */
  thoughtSignature?: string
}

interface GeminiContent {
  role: string
  parts: GeminiPart[]
}

// Gemini function declarations only accept an OpenAPI subset; JSON Schema
// keywords like $schema, additionalProperties and propertyNames make the
// whole request fail validation.
const GEMINI_SCHEMA_KEYS = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'default',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'properties',
  'required',
  'items',
  'propertyOrdering',
  'anyOf',
])

function toGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(
    schema as Record<string, unknown>,
  )) {
    if (!GEMINI_SCHEMA_KEYS.has(key)) continue
    if (key === 'properties' && value && typeof value === 'object') {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([name, sub]) => [
          name,
          toGeminiSchema(sub),
        ]),
      )
    } else if (key === 'items') {
      out[key] = toGeminiSchema(value)
    } else if (key === 'anyOf' && Array.isArray(value)) {
      out[key] = value.map(toGeminiSchema)
    } else if (key === 'type' && Array.isArray(value)) {
      // JSON Schema union like ["string","null"] → Gemini type + nullable
      const types = value.filter(t => t !== 'null')
      out.type = types[0] ?? 'string'
      if (value.includes('null')) out.nullable = true
    } else {
      out[key] = value
    }
  }
  return out
}

function domainToolsToGemini(
  tools: DomainToolDefinition[],
): Record<string, unknown> {
  return {
    functionDeclarations: tools.map(tool => ({
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      parameters: tool.input_schema
        ? toGeminiSchema(tool.input_schema)
        : { type: 'object', properties: {} },
    })),
  }
}

function domainToolChoiceToGemini(
  toolChoice: DomainMessageRequest['toolChoice'],
): Record<string, unknown> | undefined {
  if (!toolChoice) return undefined
  const modeMap: Record<string, string> = {
    auto: 'AUTO',
    any: 'ANY',
    none: 'NONE',
  }
  const mode = modeMap[toolChoice.type]
  if (!mode) return undefined
  return { functionCallingConfig: { mode } }
}

function domainMessagesToGemini(messages: DomainMessageParam[]): {
  contents: GeminiContent[]
  toolIdToName: Map<string, string>
} {
  const toolIdToName = new Map<string, string>()
  for (const msg of messages) {
    if (msg.role === 'assistant') {
      for (const block of msg.content) {
        if (block.type === 'tool_use' && block.id && block.name) {
          toolIdToName.set(block.id, block.name)
        }
      }
    }
  }

  const contents: GeminiContent[] = []
  for (const msg of messages) {
    const role = msg.role === 'assistant' ? 'model' : 'user'
    const parts: GeminiPart[] = []
    let sawFunctionCallThisTurn = false

    for (const block of msg.content) {
      // A thought signature is metadata on the whole Part, so it survives on
      // whichever block it arrived with. Gemini 3 rejects a multi-step
      // function call whose signature is missing.
      const providerState = (block as { providerState?: ProviderState })
        .providerState
      const signature =
        providerState?.gemini?.thoughtSignature ??
        providerState?.vertex?.thoughtSignature
      const withSignature = <T extends GeminiPart>(part: T): T =>
        signature ? { ...part, thoughtSignature: signature } : part

      if (block.type === 'reasoning') {
        // Replaying the summary text as a thought part keeps the signature
        // attached to the part it was minted for. An empty-text part is
        // represented without the `text` key (the API rejects empty parts
        // when another field is present).
        const text = (block as { text: string }).text || ''
        parts.push(
          withSignature({
            ...(text || !signature ? { text } : {}),
            thought: true,
          }),
        )
      } else if (block.type === 'text') {
        const text = (block as { text: string }).text
        parts.push(
          withSignature({
            ...(text || !signature ? { text } : {}),
          }),
        )
      } else if (block.type === 'tool_use') {
        const tb = block as { name: string; input: unknown }
        const base: GeminiPart = {
          functionCall: {
            name: tb.name || '',
            args: (tb.input as Record<string, unknown>) || {},
          },
        }
        if (signature) {
          parts.push({ ...base, thoughtSignature: signature })
        } else if (role === 'model' && !sawFunctionCallThisTurn) {
          // Synthetic/migrated history has no real signature to preserve.
          parts.push({
            ...base,
            thoughtSignature: SKIP_THOUGHT_SIGNATURE_VALIDATOR,
          })
        } else {
          parts.push(base)
        }
        sawFunctionCallThisTurn = true
      } else if (block.type === 'tool_result') {
        const tr = block as {
          tool_use_id: string
          content?: string | Array<{ type: string; text?: string }>
        }
        const toolName = toolIdToName.get(tr.tool_use_id || '') || 'unknown'
        let resultContent: unknown
        if (typeof tr.content === 'string') {
          resultContent = tr.content
        } else if (Array.isArray(tr.content)) {
          resultContent = tr.content
            .map(c => {
              if (c.type === 'text') return (c as { text?: string }).text ?? ''
              if (c.type === 'image') return '[Image data]'
              return ''
            })
            .join('\n')
        } else {
          resultContent = ''
        }
        parts.push({
          functionResponse: {
            name: toolName,
            response: { content: resultContent },
          },
        })
      } else if (block.type === 'image') {
        const src = (
          block as {
            source: { type: string; media_type: string; data: string }
          }
        ).source
        if (src?.type === 'base64') {
          parts.push({
            inlineData: {
              mimeType: src.media_type,
              data: src.data,
            },
          })
        }
      }
    }

    if (parts.length > 0) {
      // Vertex AI Gemini 3.6+/4 rejects a user turn where text or inlineData
      // trails a functionResponse ("Requests ending with a model turn are not
      // supported."). Split after the last functionResponse on every user turn
      // (not just the last) so prefix bytes stay identical across turns for
      // automatic prefix caching and cache-sharing forks.
      if (role === 'user') {
        let lastFnRespIdx = -1
        for (let i = parts.length - 1; i >= 0; i--) {
          if (parts[i]!.functionResponse !== undefined) {
            lastFnRespIdx = i
            break
          }
        }
        if (lastFnRespIdx >= 0 && lastFnRespIdx < parts.length - 1) {
          contents.push({ role, parts: parts.slice(0, lastFnRespIdx + 1) })
          contents.push({ role, parts: parts.slice(lastFnRespIdx + 1) })
          continue
        }
      }
      contents.push({ role, parts })
    }
  }

  return { contents, toolIdToName }
}

/** Our effort names → Gemini thinking levels. Wire values are lowercase: the
 * REST API silently treats an UPPERCASE string as unset and falls back to the
 * model's default level (with the latency/tool-use degradation that implies). */
const GEMINI_THINKING_LEVELS: Record<string, string> = {
  none: 'minimal',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'high',
}

const GEMINI_THINKING_LEVEL_RANK: Record<string, number> = {
  minimal: 0,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
}

const GEMINI_XHIGH_MODEL_RE = /neon|hydrogen|helium/i
const GEMINI_V4_MODEL_RE = /gemini-(?:4|helium)/i

// Only Gemini 4 Neon, Hydrogen, and Helium accept `xhigh`; Carbon and older
// families cap at `high`.
function geminiSupportsXhigh(model: string): boolean {
  return GEMINI_XHIGH_MODEL_RE.test(model)
}

// Gemini 4 models cannot disable thinking, and `thinkingBudget` is deprecated
// there (it maps to a level with a warning).
function geminiIsV4(model: string): boolean {
  return GEMINI_V4_MODEL_RE.test(model)
}

/**
 * Clamp a wire level to the model's declared effort levels. Model entries such
 * as fixed `-high` endpoints reject any other `thinkingLevel`, so a budget
 * heuristic must never send a level the config says is unavailable.
 */
function clampToDeclaredEffortLevels(
  level: string,
  effortLevels: readonly string[] | undefined,
): string {
  if (!effortLevels || effortLevels.length === 0) return level
  const target = GEMINI_THINKING_LEVEL_RANK[level]
  if (target === undefined) return level
  let best = level
  let bestRank = -1
  let bestDist = Infinity
  for (const effort of effortLevels) {
    const mapped = GEMINI_THINKING_LEVELS[effort] ?? effort
    const rank = GEMINI_THINKING_LEVEL_RANK[mapped]
    if (rank === undefined) continue
    if (rank === target) return mapped
    const dist = Math.abs(rank - target)
    // Ties favor the higher level: overshooting is safer than downgrading a
    // model that only accepts `high`.
    if (dist < bestDist || (dist === bestDist && rank > bestRank)) {
      best = mapped
      bestRank = rank
      bestDist = dist
    }
  }
  return bestRank >= 0 ? best : level
}

/**
 * Build `generationConfig.thinkingConfig`.
 *
 * Gemini 4 models take a coarse `thinkingLevel` instead of `thinkingBudget`
 * (sending both is an error). When the model exposes an effort dial, honor it
 * for both adaptive and budget-based thinking: a default max budget must not
 * override the selected level (fixed-level endpoints only accept e.g. `high`).
 * Budgets remain the fallback for models without an effort dial.
 *
 * `includeThoughts` is independent of whether the model thinks: without it the
 * model still reasons and still bills for it, we just never see the summary.
 */
function domainThinkingToGemini(
  request: DomainMessageRequest,
  effortLevels?: readonly string[],
): Record<string, unknown> | undefined {
  const thinking = request.thinking
  if (!thinking) return undefined

  if (thinking.type === 'disabled') {
    // Omit thinkingConfig on Gemini 4 so the server keeps its default level
    // instead of receiving a deprecated zero budget.
    if (geminiIsV4(request.model)) return undefined
    // 0 disables on the Flash families; Pro ignores it and keeps thinking,
    // which the API accepts rather than rejects.
    return { thinkingBudget: 0, includeThoughts: false }
  }

  const effort = (request.outputConfig as { effort?: string } | undefined)
    ?.effort
  const effortLevel = effort ? GEMINI_THINKING_LEVELS[effort] : undefined

  let level: string | undefined
  if (thinking.type === 'adaptive' || effortLevel) {
    level = effortLevel
  } else {
    const budget = thinking.budgetTokens
    if (budget <= 4096) level = 'low'
    else if (budget <= 16384) level = 'medium'
    else if (budget <= 32768) level = 'high'
    else level = 'xhigh'
  }

  if (level === 'xhigh' && !geminiSupportsXhigh(request.model)) level = 'high'
  if (level) level = clampToDeclaredEffortLevels(level, effortLevels)

  return {
    includeThoughts: true,
    ...(level && { thinkingLevel: level }),
  }
}

function domainRequestToGeminiBody(
  request: DomainMessageRequest,
  options: { sessionId?: string; effortLevels?: readonly string[] } = {},
): Record<string, unknown> {
  const { sessionId, effortLevels } = options
  const body: Record<string, unknown> = {}
  // Top-level session_id pins a conversation to one serving replica so the
  // implicit prefix cache stays warm (Gemini ignores session HTTP headers).
  if (sessionId) body.session_id = sessionId

  if (request.system && request.system.length > 0) {
    const systemText = request.system
      .filter(b => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('\n')
    if (systemText) {
      body.systemInstruction = { parts: [{ text: systemText }] }
    }
  }

  const { contents } = domainMessagesToGemini(request.messages)
  body.contents = contents

  if (request.tools && request.tools.length > 0) {
    body.tools = [domainToolsToGemini(request.tools)]
    const toolConfig = domainToolChoiceToGemini(request.toolChoice)
    if (toolConfig) {
      body.toolConfig = toolConfig
    }
  }

  const generationConfig: Record<string, unknown> = {}
  if (request.maxTokens) generationConfig.maxOutputTokens = request.maxTokens
  if (request.temperature !== undefined)
    generationConfig.temperature = request.temperature
  if (request.stopSequences)
    generationConfig.stopSequences = request.stopSequences

  const thinkingConfig = domainThinkingToGemini(request, effortLevels)
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig
  }

  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig
  }

  return body
}

function geminiFinishReasonToStopReason(
  reason: string | undefined,
  hadToolCalls: boolean,
): DomainStopReason | null {
  if (hadToolCalls) return 'tool_use'
  if (!reason) return 'end_turn'
  if (reason === 'SAFETY' || reason === 'RECITATION') return null
  if (reason === 'MAX_TOKENS') return 'max_tokens'
  return 'end_turn'
}

// Gemini reports `candidatesTokenCount` exclusive of `thoughtsTokenCount`, and
// `toolUsePromptTokenCount` as additional billed input; the domain contract
// expects inclusive counts.
function geminiUsageTotals(counts: {
  promptTokens?: number
  toolUsePromptTokens?: number
  cachedTokens?: number
  visibleOutputTokens?: number
  thoughtTokens?: number
}): { inputTokens: number; outputTokens: number } {
  return {
    inputTokens: Math.max(
      0,
      (counts.promptTokens ?? 0) +
        (counts.toolUsePromptTokens ?? 0) -
        (counts.cachedTokens ?? 0),
    ),
    outputTokens:
      (counts.visibleOutputTokens ?? 0) + (counts.thoughtTokens ?? 0),
  }
}

async function* parseGeminiStream(
  response: Response,
  modelId: string,
  providerType: ProviderType,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
): AsyncGenerator<DomainStreamEvent> {
  const messageId = `msg_gemini_${Date.now()}`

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
  let promptTokens = 0
  let visibleOutputTokens = 0
  let thoughtTokens = 0
  let toolUsePromptTokens = 0
  let cacheReadInputTokens = 0
  // Gemini streams thought summaries and answer text as sibling text parts
  // distinguished only by a `thought` flag, so the open block's kind has to be
  // tracked to know when one ends and the other begins.
  let openBlockKind: 'text' | 'reasoning' | null = null
  let pendingSignature: string | undefined
  let hadToolCalls = false
  let lastFinishReason: string | undefined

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

  function closeCurrentTextBlock(): DomainStreamEvent | null {
    if (!openBlockKind) return null
    openBlockKind = null
    const signature = pendingSignature
    pendingSignature = undefined
    const event: DomainStreamEvent = {
      type: 'content_block_stop',
      index: contentBlockIndex,
      ...(signature && {
        providerState: { gemini: { thoughtSignature: signature } },
      }),
    }
    contentBlockIndex++
    return event
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data: ')) continue

        const dataStr = trimmed.slice(6)
        if (dataStr === '[DONE]') continue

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

        const usageMetadata = chunk.usageMetadata as
          | Record<string, number>
          | undefined
        if (usageMetadata) {
          if (usageMetadata.candidatesTokenCount !== undefined) {
            visibleOutputTokens = usageMetadata.candidatesTokenCount
          }
          if (usageMetadata.thoughtsTokenCount !== undefined) {
            thoughtTokens = usageMetadata.thoughtsTokenCount
          }
          if (usageMetadata.toolUsePromptTokenCount !== undefined) {
            toolUsePromptTokens = usageMetadata.toolUsePromptTokenCount
          }
          if (usageMetadata.cachedContentTokenCount !== undefined) {
            cacheReadInputTokens = usageMetadata.cachedContentTokenCount
          }
          if (usageMetadata.promptTokenCount !== undefined) {
            promptTokens = usageMetadata.promptTokenCount
          }
        }

        const candidates = chunk.candidates as
          | Array<Record<string, unknown>>
          | undefined
        if (!candidates || candidates.length === 0) continue

        const candidate = candidates[0]
        const content = candidate.content as
          | { role?: string; parts?: GeminiPart[] }
          | undefined
        const finishReason = candidate.finishReason as string | undefined

        if (content?.parts) {
          for (const part of content.parts) {
            const signatureState = part.thoughtSignature
              ? { gemini: { thoughtSignature: part.thoughtSignature } }
              : undefined
            if (part.text !== undefined) {
              // Vertex AI's final chunk after functionCall routinely carries
              // an empty text part with no thoughtSignature; skip it so we
              // do not emit a bogus empty text block or replay `{ text: "" }`.
              // A signature-only empty text part still enters so its signature
              // is preserved.
              if (part.text || part.thoughtSignature) {
                const kind = part.thought ? 'reasoning' : 'text'
                // Never merge a signed part with another part: a new signature
                // starts a new block, and a signed open block closes before an
                // unsigned part continues the run.
                if (
                  openBlockKind === kind &&
                  (part.thoughtSignature || pendingSignature)
                ) {
                  const closeEvent = closeCurrentTextBlock()
                  if (closeEvent) yield closeEvent
                }
                if (openBlockKind !== kind) {
                  const closeEvent = closeCurrentTextBlock()
                  if (closeEvent) yield closeEvent
                  yield {
                    type: 'content_block_start',
                    index: contentBlockIndex,
                    content_block:
                      kind === 'reasoning'
                        ? {
                            type: 'reasoning',
                            text: '',
                            ...(signatureState && {
                              providerState: signatureState,
                            }),
                          }
                        : {
                            type: 'text',
                            text: '',
                            ...(signatureState && {
                              providerState: signatureState,
                            }),
                          },
                  }
                  openBlockKind = kind
                }
                if (part.text) {
                  yield {
                    type: 'content_block_delta',
                    index: contentBlockIndex,
                    delta:
                      kind === 'reasoning'
                        ? { type: 'thinking_delta', thinking: part.text }
                        : { type: 'text_delta', text: part.text },
                  }
                }
                if (part.thoughtSignature) {
                  pendingSignature = part.thoughtSignature
                }
              }
            }

            if (part.functionCall) {
              const closeEvent = closeCurrentTextBlock()
              if (closeEvent) yield closeEvent

              hadToolCalls = true
              const toolUseId = `toolu_gemini_${Date.now()}_${contentBlockIndex}`

              yield {
                type: 'content_block_start',
                index: contentBlockIndex,
                content_block: {
                  type: 'tool_use',
                  id: toolUseId,
                  name: part.functionCall.name,
                  input: {},
                  ...(signatureState && { providerState: signatureState }),
                },
              }
              yield {
                type: 'content_block_delta',
                index: contentBlockIndex,
                delta: {
                  type: 'input_json_delta',
                  partial_json: JSON.stringify(part.functionCall.args || {}),
                },
              }
              yield {
                type: 'content_block_stop',
                index: contentBlockIndex,
                ...(signatureState && { providerState: signatureState }),
              }
              contentBlockIndex++
            }
          }
        }

        if (finishReason) {
          lastFinishReason = finishReason
          const closeEvent = closeCurrentTextBlock()
          if (closeEvent) yield closeEvent

          if (finishReason === 'SAFETY' || finishReason === 'RECITATION') {
            const normalized = normalizeError({ finishReason }, providerType)
            throw new DomainTransportError({
              normalized: { ...normalized, kind: 'content_filter' },
              raw: { finishReason },
            })
          }
        }
      }
    }
  } catch (error) {
    const closeEvent = closeCurrentTextBlock()
    if (closeEvent) yield closeEvent

    if (error instanceof DomainTransportError) throw error
    if (error instanceof DomainUserAbortError) throw error

    const normalized = normalizeError(
      { mid_stream: true, cause: error },
      providerType,
    )
    throw new DomainTransportError({ normalized, raw: error })
  }

  const closeEvent = closeCurrentTextBlock()
  if (closeEvent) yield closeEvent

  const usage = geminiUsageTotals({
    promptTokens,
    toolUsePromptTokens,
    cachedTokens: cacheReadInputTokens,
    visibleOutputTokens,
    thoughtTokens,
  })

  yield {
    type: 'message_delta',
    delta: {
      stop_reason: geminiFinishReasonToStopReason(
        lastFinishReason,
        hadToolCalls,
      ),
      stop_sequence: null,
    },
    usage: {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_input_tokens: cacheReadInputTokens,
      cache_creation_input_tokens: null,
    },
  }

  yield { type: 'message_stop' }
}

function parseGeminiNonStreamingResponse(
  body: Record<string, unknown>,
  modelId: string,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
): DomainAssistantContent {
  const candidates = body.candidates as
    | Array<Record<string, unknown>>
    | undefined
  const usageMetadata = body.usageMetadata as Record<string, number> | undefined

  const content: DomainContentBlock[] = []
  let hadToolCalls = false

  if (candidates && candidates.length > 0) {
    const candidate = candidates[0]
    const candidateContent = candidate.content as
      | { role?: string; parts?: GeminiPart[] }
      | undefined
    const finishReason = candidate.finishReason as string | undefined

    if (
      finishReason &&
      (finishReason === 'SAFETY' || finishReason === 'RECITATION')
    ) {
      const normalized = normalizeError({ finishReason }, 'gemini')
      throw new DomainTransportError({
        normalized: { ...normalized, kind: 'content_filter' },
        raw: { finishReason },
      })
    }

    if (candidateContent?.parts) {
      for (const part of candidateContent.parts) {
        // A thought signature is metadata on the whole Part, so it is kept on
        // whichever block that part becomes.
        const providerState = part.thoughtSignature
          ? { gemini: { thoughtSignature: part.thoughtSignature } }
          : undefined

        if (part.text !== undefined) {
          // A part carrying only a signature and no text must not be dropped.
          if (part.thought) {
            content.push({
              type: 'reasoning',
              text: part.text,
              ...(providerState && { providerState }),
            })
          } else if (part.text || providerState) {
            content.push({
              type: 'text',
              text: part.text,
              ...(providerState && { providerState }),
            })
          }
        }
        if (part.functionCall) {
          hadToolCalls = true
          content.push({
            type: 'tool_use',
            id: `toolu_gemini_${Date.now()}_${content.length}`,
            name: part.functionCall.name,
            input: part.functionCall.args || {},
            ...(providerState && { providerState }),
          })
        }
      }
    }
  }

  const stopReason: DomainStopReason = hadToolCalls ? 'tool_use' : 'end_turn'
  const usage = geminiUsageTotals({
    promptTokens: usageMetadata?.promptTokenCount,
    toolUsePromptTokens: usageMetadata?.toolUsePromptTokenCount,
    cachedTokens: usageMetadata?.cachedContentTokenCount,
    visibleOutputTokens: usageMetadata?.candidatesTokenCount,
    thoughtTokens: usageMetadata?.thoughtsTokenCount,
  })

  return {
    id: `msg_gemini_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    content,
    model: modelId,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_input_tokens: usageMetadata?.cachedContentTokenCount ?? 0,
      cache_creation_input_tokens: null,
    },
  }
}

function defaultVertexBaseUrl(region: string): string {
  if (region === 'global') {
    return 'https://aiplatform.googleapis.com/v1'
  }
  if (region === 'us' || region === 'eu') {
    return `https://aiplatform.${region}.rep.googleapis.com/v1`
  }
  return `https://${region}-aiplatform.googleapis.com/v1`
}

function geminiEndpoint(
  provider: ResolvedProviderTarget,
  model: string,
  access: GoogleAuthResult,
  cacheKey?: string,
) {
  const { config } = provider
  const headers: Record<string, string> = {
    ...getAdditionalHeaders(provider),
    'Content-Type': 'application/json',
  }
  if (config.auth?.active === 'apiKey') {
    const baseUrl = (
      config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
    ).replace(/\/$/, '')
    const studioModel = model.startsWith('models/') ? model : `models/${model}`
    headers['x-goog-api-key'] = access.token
    // The Developer API does not accept Vertex's session_id body field.
    headers['session-id'] = cacheKey ?? getSessionId()
    return {
      baseUrl,
      modelUrl: `${baseUrl}/${studioModel}`,
      headers,
      studioModel,
    }
  }

  const region = config.auth?.gcp?.region || 'us-central1'
  const projectId = config.auth?.gcp?.projectId || access.projectId || ''
  const baseUrl = (config.baseUrl || defaultVertexBaseUrl(region)).replace(
    /\/$/,
    '',
  )
  const modelUrl = `${baseUrl}/projects/${projectId}/locations/${region}/publishers/google/models/${model}`
  headers.Authorization = `Bearer ${access.token}`
  return { baseUrl, modelUrl, headers, studioModel: undefined }
}

async function geminiGenerationRequest(
  provider: ResolvedProviderTarget,
  request: DomainMessageRequest,
) {
  const access = await requireGoogleAccessToken(provider.config, 'gemini')
  const cacheKey = request.cacheKey ?? getSessionId()
  const { modelUrl, headers, studioModel } = geminiEndpoint(
    provider,
    request.model,
    access,
    cacheKey,
  )
  const body = domainRequestToGeminiBody(request, {
    sessionId: studioModel ? undefined : cacheKey,
    effortLevels: provider.model?.effortLevels,
  })
  return { modelUrl, headers, body }
}

// Gemini reports prompt-size overflow as INVALID_ARGUMENT (400) rather than a
// distinct status code, e.g. "The input token count (202188) exceeds the
// maximum number of tokens allowed (131072)."
const GEMINI_CONTEXT_OVERFLOW_RE =
  /\binput token count\b.*exceeds the maximum number of tokens|\btoken count\b.*exceeds.*maximum/i

export const geminiAdapter: ProviderAdapter = {
  providerType: 'gemini',

  async createStream(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
    onActivity?: () => void,
  ): Promise<DomainStreamingResponse> {
    const fetch = fetchOverride ?? globalThis.fetch
    const { modelUrl, headers, body } = await geminiGenerationRequest(
      provider,
      request,
    )

    let response: Response
    try {
      response = await fetch(`${modelUrl}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      handleFetchError(error, signal, 'gemini', this.normalizeError)
    }

    await assertOkResponse(response, 'gemini', this.normalizeError)

    const activeResponse = tapResponseActivity(response, onActivity)
    const stream = parseGeminiStream(
      activeResponse,
      request.model,
      'gemini',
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
    const fetch = fetchOverride ?? globalThis.fetch
    const { modelUrl, headers, body } = await geminiGenerationRequest(
      provider,
      request,
    )

    let response: Response
    try {
      response = await fetch(`${modelUrl}:generateContent`, {
        method: 'POST',
        headers,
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
        'gemini',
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
        'gemini',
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
      message: parseGeminiNonStreamingResponse(
        json,
        request.model,
        this.normalizeError,
      ),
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
    if (!resolved || resolved.config.type !== 'gemini') return null

    const access = await resolveGoogleAccessToken(resolved.config)
    if (!access) {
      throw new Error(
        'No Google credentials resolved for gemini token counting',
      )
    }

    const { baseUrl, modelUrl, headers, studioModel } = geminiEndpoint(
      resolved,
      normalizeModelStringForAPI(model),
      access,
    )
    const url = resolveTokenCountUrl(
      baseUrl,
      options?.endpoint,
      `${modelUrl}:countTokens`,
    )
    if (!url) return null

    const body: Record<string, unknown> = {
      contents: translateToGeminiContents(messages),
    }
    if (options?.system) {
      body.systemInstruction = {
        parts: [{ text: options.system }],
      }
    }
    const namedTools = tools
      .filter(tool => tool.name)
      .map(tool => ({
        name: String(tool.name),
        description: tool.description ?? undefined,
        input_schema: tool.input_schema,
      }))
    if (namedTools.length > 0) {
      body.tools = [domainToolsToGemini(namedTools as DomainToolDefinition[])]
    }

    // AI Studio accepts either contents alone or a full generation request.
    const countRequest =
      studioModel && (body.systemInstruction || body.tools)
        ? { generateContentRequest: { model: studioModel, ...body } }
        : body
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(countRequest),
    })

    if (TOKEN_COUNT_UNSUPPORTED_STATUSES.has(response.status)) return null
    if (!response.ok) {
      throw new Error(
        `Gemini token-count endpoint failed: ${response.status} ${await response.text()}`,
      )
    }
    const json = (await response.json()) as { totalTokens?: unknown }
    if (typeof json.totalTokens !== 'number') {
      throw new Error('Gemini token-count endpoint returned no totalTokens')
    }
    return { inputTokens: json.totalTokens, outputTokens: 0 }
  },

  normalizeError(raw: unknown, providerType: ProviderType): NormalizedApiError {
    const r = (raw ?? {}) as {
      status?: number
      body?: unknown
      headers?: Headers | Record<string, string>
      mid_stream?: boolean
      cause?: unknown
      finishReason?: string
    }
    // SAFETY / RECITATION on a candidate is Google's content-filter signal.
    if (r.finishReason === 'SAFETY' || r.finishReason === 'RECITATION') {
      return {
        kind: 'content_filter',
        message: `Google ${r.finishReason}`,
        providerType,
        raw,
      }
    }

    // Google error shape: { error: { code, status, message } }
    let googleStatus: string | undefined
    let errMessage: string | undefined
    if (r.body) {
      try {
        const parsed =
          typeof r.body === 'string'
            ? (JSON.parse(r.body) as {
                error?: { code?: number; status?: string; message?: string }
              })
            : (r.body as {
                error?: { code?: number; status?: string; message?: string }
              })
        googleStatus = parsed?.error?.status
        errMessage = parsed?.error?.message
      } catch {
        // body is not JSON.
      }
    }

    const reclassifyByGoogleStatus = (
      base: NormalizedApiError,
    ): NormalizedApiError => {
      if (
        (googleStatus === 'INVALID_ARGUMENT' ||
          base.kind === 'invalid_request') &&
        errMessage &&
        GEMINI_CONTEXT_OVERFLOW_RE.test(errMessage)
      ) {
        return { ...base, kind: 'context_overflow' }
      }
      if (!googleStatus) return base
      if (googleStatus === 'RESOURCE_EXHAUSTED') {
        return { ...base, kind: 'rate_limit' }
      }
      if (
        googleStatus === 'PERMISSION_DENIED' ||
        googleStatus === 'UNAUTHENTICATED'
      ) {
        return { ...base, kind: 'auth' }
      }
      if (googleStatus === 'INVALID_ARGUMENT' || googleStatus === 'NOT_FOUND') {
        return { ...base, kind: 'invalid_request' }
      }
      if (googleStatus === 'UNAVAILABLE' || googleStatus === 'INTERNAL') {
        return { ...base, kind: 'server' }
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
      return reclassifyByGoogleStatus(base)
    }

    const causeMsg =
      r.cause instanceof Error
        ? r.cause.message
        : String(r.cause ?? 'stream error')
    // Mid-stream / pre-stream connection errors with no HTTP status are
    // classified `transport` so withRetry treats them as retryable.
    const base: NormalizedApiError = {
      kind: 'transport',
      message: errMessage ?? causeMsg,
      providerType,
      raw,
    }
    return reclassifyByGoogleStatus(base)
  },
}
