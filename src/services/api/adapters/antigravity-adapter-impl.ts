/**
 * Antigravity (Google Gemini Code Assist / cloudcode-pa) adapter.
 *
 * Speaks the Antigravity wire format: a Gemini generateContent payload wrapped
 * in the v1internal envelope `{project, requestId, request, model, userAgent,
 * requestType}`, with SSE `data:` frames whose payloads are envelope-wrapped
 * Gemini responses (`{response: {...}}`) and server-side continuation legs.
 *
 * Works in two modes with the same code (transport pluggable via
 * `config.baseUrl`, following the codex adapter's `isProxied` convention):
 * - Direct: no baseUrl → cloudcode-pa hosts, own OAuth tokens.
 * - Proxied: baseUrl (e.g. llm-proxy's /antigravity mount) → sibling mounts
 *   `${baseUrl}/daily` and `${baseUrl}/aicode`; the proxy injects Google-side
 *   auth and the Antigravity user-agent.
 *
 * No TLS/JA3 emulation by design: the official client that speaks to
 * cloudcode-pa is the Go `language_server` / agy CLI (Go crypto/tls
 * fingerprint), and Gemini CLI served the same backend for a year on
 * Node/OpenSSL — the backend cannot hard-gate on a Chrome JA3 without
 * breaking Google's own clients. Flagship-model gates that ARE documented
 * are UA format/version (404 for non-antigravity/hub/), not TLS.
 */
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
import {
  getProviderRegistry,
  type ResolvedProvider,
} from '../../../utils/model/providerRegistry.js'
import { requireAntigravityAccessToken } from './antigravityAuth.js'
import { SKIP_THOUGHT_SIGNATURE_VALIDATOR } from './gemini-thought-signature.js'
import { normalizeModelStringForAPI } from '../../../utils/model/modelResolution.js'
import { getAntigravityTlsFetch } from './antigravityTlsShim.js'
import {
  resolveTokenCountUrl,
  TOKEN_COUNT_UNSUPPORTED_STATUSES,
} from '../adapter.js'
import {
  ANTIGRAVITY_AICODE_HOST,
  ANTIGRAVITY_API_VERSION,
  ANTIGRAVITY_DAILY_HOST,
  ANTIGRAVITY_MAIN_HOST,
  ANTIGRAVITY_OFFICIAL_IDENTITY,
  ANTIGRAVITY_OFFICIAL_IDENTITY_SENTENCE,
  antigravityUserAgent,
} from '../../../constants/antigravity-oauth.js'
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
  tapResponseActivity,
} from './native-fetch-helpers.js'
import { randomUUID } from 'crypto'

// ── Wire types ───────────────────────────────────────────────────────────────

interface AntigravityPart {
  text?: string
  functionCall?: { name: string; args: Record<string, unknown> }
  functionResponse?: {
    name: string
    response: Record<string, unknown>
  }
  inlineData?: { mimeType: string; data: string }
  thought?: boolean
  /** Opaque signature over the model's reasoning; must be echoed back verbatim. */
  thoughtSignature?: string
}

interface AntigravityContent {
  role: string
  parts: AntigravityPart[]
}

// ── Tool schema translation (same OpenAPI subset as the Gemini adapter) ─────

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
      const types = value.filter(t => t !== 'null')
      out.type = types[0] ?? 'string'
      if (value.includes('null')) out.nullable = true
    } else {
      out[key] = value
    }
  }
  return out
}

/**
 * Official clients split tools into one functionDeclarations entry per tool
 * (preserving order) instead of bundling all declarations in a single object.
 */
function domainToolsToGemini(
  tools: DomainToolDefinition[],
): Array<Record<string, unknown>> {
  return tools.map(tool => ({
    functionDeclarations: [
      {
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        parameters: tool.input_schema
          ? toGeminiSchema(tool.input_schema)
          : { type: 'object', properties: {} },
      },
    ],
  }))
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

// ── Message translation ──────────────────────────────────────────────────────

function domainMessagesToAntigravity(messages: DomainMessageParam[]): {
  contents: AntigravityContent[]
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

  const contents: AntigravityContent[] = []
  for (const msg of messages) {
    const role = msg.role === 'assistant' ? 'model' : 'user'
    const parts: AntigravityPart[] = []
    // Only the first functionCall of a synthetic model turn carries the
    // bypass sentinel; later parallel calls and text/thought parts keep
    // their native unsigned shape (CLIProxyAPI's replay policy).
    let sawFunctionCallThisTurn = false

    for (const block of msg.content) {
      const signature = (block as { providerState?: ProviderState })
        .providerState?.antigravity?.thoughtSignature
      const withSignature = <T extends AntigravityPart>(part: T): T =>
        signature ? { ...part, thoughtSignature: signature } : part

      if (block.type === 'reasoning') {
        // Replaying the summary text as a thought part keeps the signature
        // attached to the part it was minted for. Omit empty text when the
        // part carries a signature (the API rejects empty parts).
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
        const base: AntigravityPart = {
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
      contents.push({ role, parts })
    }
  }

  return { contents, toolIdToName }
}

// ── Thinking config ──────────────────────────────────────────────────────────

const ANTIGRAVITY_THINKING_LEVELS: Record<string, string> = {
  none: 'minimal',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'high',
  max: 'high',
}

function domainThinkingToAntigravity(
  request: DomainMessageRequest,
): Record<string, unknown> | undefined {
  const thinking = request.thinking
  if (!thinking) return undefined

  if (thinking.type === 'disabled') {
    return { thinkingBudget: 0, includeThoughts: false }
  }

  if (thinking.type === 'adaptive') {
    const effort = (request.outputConfig as { effort?: string } | undefined)
      ?.effort
    const level = effort ? ANTIGRAVITY_THINKING_LEVELS[effort] : undefined
    return {
      includeThoughts: true,
      ...(level && { thinkingLevel: level }),
    }
  }

  const budget = thinking.budgetTokens
  let level: string
  if (budget <= 4096) level = 'low'
  else if (budget <= 16384) level = 'medium'
  else if (budget <= 32768) level = 'high'
  else level = 'high'
  return {
    includeThoughts: true,
    thinkingLevel: level,
  }
}

// ── Payload building + normalization ─────────────────────────────────────────

/**
 * cloudcode-pa rejects requests without safety settings on some model
 * families; the Antigravity IDE sends these defaults (4 categories OFF plus
 * CIVIC_INTEGRITY BLOCK_NONE).
 */
const DEFAULT_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'OFF' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
]

/**
 * Antigravity rejects a single-key `{"result": "<string>"}` functionResponse
 * shape; the documented Antigravity-native form is `{"output": ...}`. The
 * single-key `{"content": "<string>"}` shape (what a Gemini-SDK-style client
 * synthesizes) is normalized the same way so tool results always reach
 * cloudcode-pa in the output form.
 */
function normalizeFunctionResponseShapes(contents: AntigravityContent[]): void {
  for (const content of contents) {
    for (const part of content.parts) {
      const response = part.functionResponse?.response
      if (!response || typeof response !== 'object') continue
      const keys = Object.keys(response)
      if (
        keys.length === 1 &&
        (keys[0] === 'result' || keys[0] === 'content') &&
        typeof response[keys[0]] === 'string'
      ) {
        part.functionResponse!.response = { output: response[keys[0]] }
      }
    }
  }
}

/** cloudcode-pa 400s when history does not start with a user turn / end on a model turn. */
function enforceUserTurnBoundaries(contents: AntigravityContent[]): void {
  if (contents.length === 0) return
  if (contents[0]!.role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: '' }] })
  }
  if (contents[contents.length - 1]!.role === 'model') {
    contents.push({ role: 'user', parts: [{ text: '' }] })
  }
}

/**
 * The official client's systemInstruction always opens with the official
 * identity core (see ANTIGRAVITY_OFFICIAL_IDENTITY). Supply it when
 * missing — never double it when the caller's prompt already carries it.
 */
function withOfficialIdentity(systemText: string): string {
  // Guard on sentence 1, not the full core: a caller already opening with
  // the identity (full block, 2025 single-sentence form, or an official
  // variant) must never get a second copy prefixed.
  if (systemText.startsWith(ANTIGRAVITY_OFFICIAL_IDENTITY_SENTENCE)) {
    return systemText
  }
  return `${ANTIGRAVITY_OFFICIAL_IDENTITY}\n\n${systemText}`
}

function domainRequestToAntigravityPayload(
  request: DomainMessageRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {}

  if (request.system && request.system.length > 0) {
    const systemText = request.system
      .filter(b => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('\n')
    if (systemText) {
      // Official shape: systemInstruction carries role "user" and opens
      // with the official identity sentence.
      body.systemInstruction = {
        role: 'user',
        parts: [{ text: withOfficialIdentity(systemText) }],
      }
    }
  }

  const { contents } = domainMessagesToAntigravity(request.messages)
  normalizeFunctionResponseShapes(contents)
  enforceUserTurnBoundaries(contents)
  body.contents = contents

  if (request.tools && request.tools.length > 0) {
    body.tools = domainToolsToGemini(request.tools)
    const toolConfig = domainToolChoiceToGemini(request.toolChoice)
    if (toolConfig) {
      body.toolConfig = toolConfig
    }
  }

  const generationConfig: Record<string, unknown> = {}
  // Official clients always set a max: 65536 (Gemini) / 64000 (Free Code)
  generationConfig.maxOutputTokens =
    request.maxTokens ?? (isClaudeModelFamily(request.model) ? 64_000 : 65_536)
  if (request.temperature !== undefined)
    generationConfig.temperature = request.temperature
  if (request.stopSequences)
    generationConfig.stopSequences = request.stopSequences

  const thinkingConfig = domainThinkingToAntigravity(request)
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig
  }

  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig
  }

  if (!body.safetySettings) {
    body.safetySettings = DEFAULT_SAFETY_SETTINGS
  }

  return body
}

// ── Envelope builder ─────────────────────────────────────────────────────────

/** FNV-1a 64-bit hash formatted as a signed int64 decimal string, matching
 * the Antigravity Hub's request.sessionId format (~50% negative). */
function fnv1a64SignedDecimal(input: string): string {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  const bytes = Buffer.from(input, 'utf8')
  for (const byte of bytes) {
    hash ^= BigInt(byte)
    hash = (hash * prime) & mask
  }
  return BigInt.asIntN(64, hash).toString()
}

export interface AntigravityEnvelope {
  project: string
  requestId: string
  request: Record<string, unknown>
  model: string
  userAgent: string
  /** Official clients only mark requests that carry tools / tool turns. */
  requestType?: string
}

interface ConversationIds {
  sessionIdSource: string
  /** Stable per conversation — requestId segment 2 (official conversationId). */
  conversationId: string
  /** Stable per conversation — requestId segment 4; echoed into labels. */
  trajectoryId: string
}

function makeConversationIds(): ConversationIds {
  return {
    sessionIdSource: randomUUID(),
    conversationId: randomUUID(),
    trajectoryId: randomUUID(),
  }
}

/**
 * Enterprise (Workspace, non-@gmail) accounts use the jetski client identity;
 * consumer accounts use antigravity. Mismatching the account type fails
 * enterprise accounts upstream.
 */
function antigravityClientFingerprint(email?: string): {
  userAgent: string
  ideType: string
} {
  const isEnterprise =
    !!email &&
    !email.endsWith('@gmail.com') &&
    !email.endsWith('@googlemail.com')
  return isEnterprise
    ? { userAgent: 'jetski', ideType: 'JETSKI' }
    : { userAgent: 'antigravity', ideType: 'ANTIGRAVITY' }
}

function isClaudeModelFamily(model: string): boolean {
  return model.toLowerCase().includes('claude')
}

function isNonGeminiModelFamily(model: string): boolean {
  const lower = model.toLowerCase()
  if (lower.startsWith('gemini') || lower.startsWith('imagen')) return false
  return (
    lower.includes('claude') ||
    lower.includes('gpt') ||
    lower.includes('o3') ||
    lower.includes('o4')
  )
}

function countModelTurns(contents: Array<{ role: string }>): number {
  return contents.filter(c => c.role === 'model').length
}

/**
 * Official agent-envelope label set (captured from the official client; keys
 * must stay alphabetically ordered). `model_enum` is the account catalog's
 * model code (e.g. MODEL_PLACEHOLDER_M318), NOT the model id.
 */
function buildLabels(opts: {
  ids: ConversationIds
  requestId: string
  model: string
  modelEnum: string
  contents: Array<{ role: string }>
}): Record<string, string> {
  const isClaude = isClaudeModelFamily(opts.model)
  return {
    last_step_index: String(countModelTurns(opts.contents)),
    model_enum: opts.modelEnum,
    request_id: opts.requestId,
    trajectory_id: opts.ids.trajectoryId,
    used_claude: String(isClaude),
    used_claude_conservative: String(isClaude),
    used_non_gemini_model: String(isNonGeminiModelFamily(opts.model)),
  }
}

/**
 * Assemble the inner `request` object in the official field order:
 * contents -> systemInstruction -> tools -> labels -> generationConfig ->
 * sessionId -> rest (safetySettings, toolConfig, ...).
 */
function assembleInnerRequest(
  payload: Record<string, unknown>,
  opts: {
    ids: ConversationIds
    requestId: string
    model: string
    modelEnum: string
  },
): Record<string, unknown> {
  const { contents, systemInstruction, tools, generationConfig, ...rest } =
    payload
  const out: Record<string, unknown> = {}
  if (contents !== undefined) out.contents = contents
  if (systemInstruction !== undefined) out.systemInstruction = systemInstruction
  if (tools !== undefined) out.tools = tools
  out.labels = buildLabels({
    ids: opts.ids,
    requestId: opts.requestId,
    model: opts.model,
    modelEnum: opts.modelEnum,
    contents: (contents as Array<{ role: string }> | undefined) ?? [],
  })
  if (generationConfig !== undefined) out.generationConfig = generationConfig
  out.sessionId = fnv1a64SignedDecimal(opts.ids.sessionIdSource)
  Object.assign(out, rest)
  return out
}

/** Whether the payload marks this as an agent request (tools or tool turns). */
function isAgentPayload(payload: Record<string, unknown>): boolean {
  const tools = payload.tools as unknown[] | undefined
  if (tools && tools.length > 0) return true
  const contents = payload.contents as
    | Array<{ parts?: Array<Record<string, unknown>> }>
    | undefined
  return (
    contents?.some(c =>
      c.parts?.some(
        p => p.functionCall !== undefined || p.functionResponse !== undefined,
      ),
    ) ?? false
  )
}

function buildEnvelope(opts: {
  projectId: string
  model: string
  payload: Record<string, unknown>
  ids: ConversationIds
  step: number
  modelEnum: string
  accountEmail?: string
}): AntigravityEnvelope {
  const requestId = `agent/${opts.ids.conversationId}/${Date.now()}/${opts.ids.trajectoryId}/${opts.step}`
  return {
    project: opts.projectId,
    requestId,
    request: assembleInnerRequest(opts.payload, {
      ids: opts.ids,
      requestId,
      model: opts.model,
      modelEnum: opts.modelEnum,
    }),
    model: opts.model,
    userAgent: antigravityClientFingerprint(opts.accountEmail).userAgent,
    ...(isAgentPayload(opts.payload) ? { requestType: 'agent' } : {}),
  }
}

/**
 * Continuation leg: the server cut the response with a continuationToken.
 * The retry envelope keeps ONLY the continuation bookkeeping in `request`
 * (contents/tools/systemInstruction/generationConfig/safetySettings dropped).
 */
function buildContinuationEnvelope(opts: {
  previous: AntigravityEnvelope
  continuationToken: string
  ids: ConversationIds
  step: number
  modelEnum: string
  accountEmail?: string
}): AntigravityEnvelope {
  const requestId = `agent/${opts.ids.conversationId}/${Date.now()}/${opts.ids.trajectoryId}/${opts.step}`
  return {
    project: opts.previous.project,
    requestId,
    request: {
      continuationToken: opts.continuationToken,
      sessionId: fnv1a64SignedDecimal(opts.ids.sessionIdSource),
      labels: buildLabels({
        ids: opts.ids,
        requestId,
        model: opts.previous.model,
        modelEnum: opts.modelEnum,
        contents: [],
      }),
    },
    model: opts.previous.model,
    userAgent: antigravityClientFingerprint(opts.accountEmail).userAgent,
    ...(opts.previous.requestType !== undefined
      ? { requestType: opts.previous.requestType }
      : {}),
  }
}

// ── Endpoints ────────────────────────────────────────────────────────────────

interface AntigravityEndpoints {
  main: string
  daily: string
  aicode: string
  isProxied: boolean
}

function resolveEndpoints(config: ProviderConfig): AntigravityEndpoints {
  if (config.baseUrl) {
    const base = config.baseUrl.replace(/\/$/, '')
    return {
      main: base,
      daily: `${base}/daily`,
      aicode: `${base}/aicode`,
      isProxied: true,
    }
  }
  return {
    main: ANTIGRAVITY_MAIN_HOST,
    daily: ANTIGRAVITY_DAILY_HOST,
    aicode: ANTIGRAVITY_AICODE_HOST,
    isProxied: false,
  }
}

function antigravityHeaders(
  token: string,
  endpoints: AntigravityEndpoints,
  extraHeaders: Readonly<Record<string, string>>,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...extraHeaders,
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  }
  // Direct mode must present the Antigravity Hub fingerprint itself; in
  // proxied mode llm-proxy injects it.
  if (!endpoints.isProxied) {
    headers['User-Agent'] = antigravityUserAgent()
  }
  return headers
}

// ── Project resolution ───────────────────────────────────────────────────────

// Per-process cache keyed by provider slot name — cloudaicompanionProject
// ids are stable per account.
const projectCache = new Map<string, string>()

/** Test hook: drop the per-provider project cache. */
export function clearAntigravityProjectCache(): void {
  projectCache.clear()
}

// Per-process catalog cache keyed by provider slot name: model id -> official
// model_enum code (e.g. MODEL_PLACEHOLDER_M318). Best-effort — falls back to
// the official default enum when the catalog cannot be fetched.
const modelEnumCache = new Map<string, Map<string, string>>()

/**
 * Fallback label code: the official client's default catalog entry
 * (gemini-3.8-flash-high's MODEL_PLACEHOLDER_M318).
 */
const DEFAULT_MODEL_ENUM = 'MODEL_PLACEHOLDER_M318'

/** Test hook: drop the per-provider model-enum cache. */
export function clearAntigravityModelEnumCache(): void {
  modelEnumCache.clear()
}

async function resolveModelEnumMap(
  provider: ResolvedProviderTarget,
  endpoints: AntigravityEndpoints,
  token: string,
  fetchImpl: typeof globalThis.fetch,
): Promise<Map<string, string>> {
  const cached = modelEnumCache.get(provider.providerName)
  if (cached) return cached

  const map = new Map<string, string>()
  try {
    const response = await fetchImpl(
      `${endpoints.main}/${ANTIGRAVITY_API_VERSION}:fetchAvailableModels`,
      {
        method: 'POST',
        headers: antigravityHeaders(
          token,
          endpoints,
          getAdditionalHeaders(provider),
        ),
        body: JSON.stringify({ project: '' }),
      },
    )
    if (response.ok) {
      const data = (await response.json()) as {
        models?: Record<string, { model?: string }>
      }
      for (const [id, info] of Object.entries(data.models ?? {})) {
        if (typeof info?.model === 'string' && info.model) {
          map.set(id, info.model)
        }
      }
    }
  } catch {
    // Catalog is best-effort; fall through to the default enum.
  }
  modelEnumCache.set(provider.providerName, map)
  return map
}

async function resolveModelEnum(
  model: string,
  provider: ResolvedProviderTarget,
  endpoints: AntigravityEndpoints,
  token: string,
  fetchImpl: typeof globalThis.fetch,
): Promise<string> {
  const map = await resolveModelEnumMap(provider, endpoints, token, fetchImpl)
  return map.get(model) ?? DEFAULT_MODEL_ENUM
}

async function resolveProjectId(
  provider: ResolvedProviderTarget,
  endpoints: AntigravityEndpoints,
  token: string,
  fetchImpl: typeof globalThis.fetch,
  accountEmail?: string,
): Promise<string> {
  const cached = projectCache.get(provider.providerName)
  if (cached) return cached

  const response = await fetchImpl(
    `${endpoints.daily}/${ANTIGRAVITY_API_VERSION}:loadCodeAssist`,
    {
      method: 'POST',
      headers: antigravityHeaders(
        token,
        endpoints,
        getAdditionalHeaders(provider),
      ),
      body: JSON.stringify({
        metadata: {
          ideType: antigravityClientFingerprint(accountEmail).ideType,
        },
        mode: 'FULL_ELIGIBILITY_CHECK',
      }),
    },
  )
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new DomainConnectionError({
      normalized: {
        kind: 'auth',
        message: `Antigravity project discovery failed: loadCodeAssist returned status ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
        providerType: 'antigravity',
        raw: null,
      },
      cause: null,
    })
  }

  const data = (await response.json()) as {
    cloudaicompanionProject?: { id?: string } | string
  }
  const project =
    typeof data.cloudaicompanionProject === 'string'
      ? data.cloudaicompanionProject
      : data.cloudaicompanionProject?.id

  if (!project) {
    throw new DomainConnectionError({
      normalized: {
        kind: 'auth',
        message:
          'This Google account has no Antigravity/Code Assist project yet. Onboard via POST ' +
          `${endpoints.daily}/${ANTIGRAVITY_API_VERSION}:onboardUser ({"tierId":...,"metadata":{"ideType":"ANTIGRAVITY"}}, then poll the returned LRO), then retry.`,
        providerType: 'antigravity',
        raw: null,
      },
      cause: null,
    })
  }

  projectCache.set(provider.providerName, project)
  return project
}

// ── Stream frame assembly ────────────────────────────────────────────────────

interface AntigravityFrame {
  response?: Record<string, unknown>
  error?: Record<string, unknown>
  [key: string]: unknown
}

/**
 * Assemble SSE `data:` events. A JSON payload may span multiple `data:` lines
 * (joined per the SSE spec with '\n'); a blank line terminates the event.
 * Frames carrying an in-band Google RPC error at HTTP 200 surface as
 * `{error}` / `{response.error}` keys.
 */
async function* assembleAntigravitySseFrames(
  response: Response,
): AsyncGenerator<Record<string, unknown>> {
  const reader = response.body?.getReader()
  if (!reader) {
    throw new Error('No response body')
  }
  const decoder = new TextDecoder()
  let buffer = ''
  let dataLines: string[] = []

  const flushEvent = (): Record<string, unknown> | null => {
    if (dataLines.length === 0) return null
    const joined = dataLines.join('\n')
    dataLines = []
    if (joined === '[DONE]' || joined.trim() === '') return null
    try {
      return JSON.parse(joined) as Record<string, unknown>
    } catch {
      // Frames split without newlines sometimes need direct concatenation.
      try {
        return JSON.parse(joined.replace(/\n/g, '')) as Record<string, unknown>
      } catch {
        return null
      }
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        if (line.trim() === '') {
          const frame = flushEvent()
          if (frame) yield frame
          continue
        }
        const trimmed = line.trim()
        if (trimmed.startsWith('data:')) {
          dataLines.push(trimmed.slice(5).trimStart())
        }
        // Non-data lines (comments, event names) are ignored — cloudcode-pa
        // uses bare data framing.
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }

  const tail = flushEvent()
  if (tail) yield tail
}

/** Unwrap the envelope `{response: <gemini response>}` and surface in-band errors. */
function unwrapAntigravityFrame(
  frame: Record<string, unknown>,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
  providerType: ProviderType,
): Record<string, unknown> {
  if (frame.error && typeof frame.error === 'object') {
    const normalized = normalizeError(
      { body: JSON.stringify({ error: frame.error }), mid_stream: true },
      providerType,
    )
    throw new DomainTransportError({ normalized, raw: frame.error })
  }
  const response = frame.response as Record<string, unknown> | undefined
  if (response && response.error && typeof response.error === 'object') {
    const normalized = normalizeError(
      { body: JSON.stringify({ error: response.error }), mid_stream: true },
      providerType,
    )
    throw new DomainTransportError({
      normalized,
      raw: response.error,
    })
  }
  if (response) return response
  // Unwrapped shape (defensive) or an empty keepalive frame.
  return frame
}

// ── Stream event generation (continuation-aware) ─────────────────────────────

const MAX_CONTINUATION_LEGS = 8

interface LegUsage {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
}

function extractUsage(
  usageMetadata: Record<string, number> | undefined,
  usage: LegUsage,
): void {
  if (!usageMetadata) return
  if (usageMetadata.candidatesTokenCount !== undefined) {
    usage.outputTokens = usageMetadata.candidatesTokenCount
  }
  if (usageMetadata.promptTokenCount !== undefined) {
    const cached =
      usageMetadata.cachedContentTokenCount ?? usage.cacheReadInputTokens
    usage.cacheReadInputTokens = cached
    usage.inputTokens = Math.max(0, usageMetadata.promptTokenCount - cached)
  }
}

function extractContinuation(candidate: Record<string, unknown> | undefined): {
  finishReason?: string
  continuationToken?: string
} {
  const finishReason = candidate?.finishReason as string | undefined
  const continuationToken = candidate?.continuationToken as string | undefined
  return { finishReason, continuationToken }
}

/** The server cut the response and supplied a continuation token (or a bare
 * CONTINUATION finish reason that expects one on the next chunk). */
function continuationRequested(leg: {
  finishReason?: string
  continuationToken?: string
}): string | null {
  if (leg.continuationToken) return leg.continuationToken
  if (leg.finishReason === 'CONTINUATION') return ''
  return null
}

async function* parseAntigravityStream(
  modelId: string,
  endpoints: AntigravityEndpoints,
  auth: { token: string; email?: string },
  provider: ResolvedProviderTarget,
  request: DomainMessageRequest,
  signal: AbortSignal,
  fetchImpl: typeof globalThis.fetch,
  normalizeError: (raw: unknown, pt: ProviderType) => NormalizedApiError,
  providerType: ProviderType = 'antigravity',
  onActivity?: () => void,
): AsyncGenerator<DomainStreamEvent> {
  const messageId = `msg_antigravity_${Date.now()}`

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
  let openBlockKind: 'text' | 'reasoning' | null = null
  let pendingSignature: string | undefined
  let hadToolCalls = false
  let lastFinishReason: string | undefined
  const usage: LegUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
  }

  function closeCurrentTextBlock(): DomainStreamEvent | null {
    if (!openBlockKind) return null
    openBlockKind = null
    const signature = pendingSignature
    pendingSignature = undefined
    const event: DomainStreamEvent = {
      type: 'content_block_stop',
      index: contentBlockIndex,
      ...(signature && {
        providerState: { antigravity: { thoughtSignature: signature } },
      }),
    }
    contentBlockIndex++
    return event
  }

  try {
    const projectId = await resolveProjectId(
      provider,
      endpoints,
      auth.token,
      fetchImpl,
      auth.email,
    )
    const modelEnum = await resolveModelEnum(
      request.model,
      provider,
      endpoints,
      auth.token,
      fetchImpl,
    )
    const ids = makeConversationIds()
    const payload = domainRequestToAntigravityPayload(request)
    let envelope = buildEnvelope({
      projectId,
      model: request.model,
      payload,
      ids,
      step: 1,
      modelEnum,
      accountEmail: auth.email,
    })
    let step = 1
    let moreLegs = true

    while (moreLegs) {
      const url = `${endpoints.main}/${ANTIGRAVITY_API_VERSION}:streamGenerateContent?alt=sse`
      let legResponse: Response
      try {
        legResponse = await fetchImpl(url, {
          method: 'POST',
          headers: antigravityHeaders(
            auth.token,
            endpoints,
            getAdditionalHeaders(provider),
          ),
          body: JSON.stringify(envelope),
          signal,
        })
      } catch (error) {
        if (
          signal.aborted ||
          (error instanceof Error && error.name === 'AbortError')
        ) {
          throw new DomainUserAbortError()
        }
        const normalized = normalizeError(
          { cause: error, mid_stream: false },
          providerType,
        )
        throw new DomainConnectionError({
          normalized: { ...normalized, kind: 'transport' },
          cause: error,
        })
      }
      await assertOkResponse(legResponse, providerType, normalizeError)
      const activeLegResponse = tapResponseActivity(legResponse, onActivity)

      let legContinuation: string | null = null

      for await (const frame of assembleAntigravitySseFrames(
        activeLegResponse,
      )) {
        const unwrapped = unwrapAntigravityFrame(
          frame,
          normalizeError,
          providerType,
        )
        extractUsage(
          unwrapped.usageMetadata as Record<string, number> | undefined,
          usage,
        )

        const candidates = unwrapped.candidates as
          | Array<Record<string, unknown>>
          | undefined
        if (!candidates || candidates.length === 0) continue
        const candidate = candidates[0]
        const content = candidate.content as
          | { role?: string; parts?: AntigravityPart[] }
          | undefined

        if (content?.parts) {
          for (const part of content.parts) {
            const signatureState = part.thoughtSignature
              ? { antigravity: { thoughtSignature: part.thoughtSignature } }
              : undefined
            if (part.text !== undefined) {
              if (part.text || part.thoughtSignature) {
                const kind = part.thought ? 'reasoning' : 'text'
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
              const toolUseId = `toolu_antigravity_${Date.now()}_${contentBlockIndex}`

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

        const leg = extractContinuation(candidate)
        if (leg.finishReason) {
          lastFinishReason = leg.finishReason
          const closeEvent = closeCurrentTextBlock()
          if (closeEvent) yield closeEvent

          if (
            leg.finishReason === 'SAFETY' ||
            leg.finishReason === 'RECITATION'
          ) {
            const normalized = normalizeError(
              { finishReason: leg.finishReason },
              providerType,
            )
            throw new DomainTransportError({
              normalized: { ...normalized, kind: 'content_filter' },
              raw: { finishReason: leg.finishReason },
            })
          }
        }

        const token = continuationRequested(leg)
        if (token !== null) {
          legContinuation = token
        }
      }

      if (legContinuation && step < MAX_CONTINUATION_LEGS) {
        step++
        envelope = buildContinuationEnvelope({
          previous: envelope,
          continuationToken: legContinuation,
          ids,
          step,
          modelEnum,
          accountEmail: auth.email,
        })
        // Continuation responses often do not re-state a finishReason; keep
        // the prior one so a terminal leg decides the stop reason.
        moreLegs = true
        continue
      }
      moreLegs = false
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

  // A stream that ended with content but no finishReason still terminates.
  const effectiveFinishReason = lastFinishReason ?? 'STOP'
  yield {
    type: 'message_delta',
    delta: {
      stop_reason: antigravityFinishReasonToStopReason(
        effectiveFinishReason,
        hadToolCalls,
      ),
      stop_sequence: null,
    },
    usage: {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_input_tokens: usage.cacheReadInputTokens,
      cache_creation_input_tokens: null,
    },
  }

  yield { type: 'message_stop' }
}

function antigravityFinishReasonToStopReason(
  reason: string | undefined,
  hadToolCalls: boolean,
): DomainStopReason | null {
  if (hadToolCalls) return 'tool_use'
  if (!reason) return 'end_turn'
  if (reason === 'SAFETY' || reason === 'RECITATION') return null
  if (reason === 'MAX_TOKENS') return 'max_tokens'
  return 'end_turn'
}

// ── Non-streaming parsing (continuation-aware) ───────────────────────────────

function parseAntigravityParts(parts: AntigravityPart[]): {
  content: DomainContentBlock[]
  hadToolCalls: boolean
} {
  const content: DomainContentBlock[] = []
  let hadToolCalls = false
  for (const part of parts) {
    const providerState = part.thoughtSignature
      ? { antigravity: { thoughtSignature: part.thoughtSignature } }
      : undefined

    if (part.text !== undefined) {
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
        id: `toolu_antigravity_${Date.now()}_${content.length}`,
        name: part.functionCall.name,
        input: part.functionCall.args || {},
        ...(providerState && { providerState }),
      })
    }
  }
  return { content, hadToolCalls }
}

// ── Model catalog helper ─────────────────────────────────────────────────────

// ── Adapter ──────────────────────────────────────────────────────────────────

// Antigravity reports prompt-size overflow via INVALID_ARGUMENT like Gemini.
const ANTIGRAVITY_CONTEXT_OVERFLOW_RE =
  /\binput token count\b.*exceeds the maximum number of tokens|\btoken count\b.*exceeds.*maximum/i

export const antigravityAdapter: ProviderAdapter = {
  providerType: 'antigravity',

  async createStream(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
    onActivity?: () => void,
  ): Promise<DomainStreamingResponse> {
    const { config } = provider
    const endpoints = resolveEndpoints(config)
    // Direct mode routes through the ag-tls Go relay (official TLS class);
    // explicit overrides (tests) and proxy mode use the caller's stack.
    const fetchImpl =
      fetchOverride ??
      (endpoints.isProxied ? globalThis.fetch : await getAntigravityTlsFetch())
    const auth = await requireAntigravityAccessToken(config)

    const stream = parseAntigravityStream(
      request.model,
      endpoints,
      auth,
      provider,
      request,
      signal,
      fetchImpl,
      this.normalizeError,
      this.providerType,
      onActivity,
    )

    // The generator owns its per-leg responses; there is no single upstream
    // Response to release, so the streaming wrapper is manual.
    return {
      stream,
      abort() {},
      release() {},
    }
  },

  async createMessage(
    provider: ResolvedProviderTarget,
    request: DomainMessageRequest,
    signal: AbortSignal,
    fetchOverride?: typeof globalThis.fetch,
  ): Promise<DomainMessageResponse> {
    const { config } = provider
    const endpoints = resolveEndpoints(config)
    const fetchImpl =
      fetchOverride ??
      (endpoints.isProxied ? globalThis.fetch : await getAntigravityTlsFetch())
    const providerType = this.providerType
    const auth = await requireAntigravityAccessToken(config)

    try {
      const projectId = await resolveProjectId(
        provider,
        endpoints,
        auth.token,
        fetchImpl,
        auth.email,
      )
      const modelEnum = await resolveModelEnum(
        request.model,
        provider,
        endpoints,
        auth.token,
        fetchImpl,
      )
      const ids = makeConversationIds()
      const payload = domainRequestToAntigravityPayload(request)
      let envelope = buildEnvelope({
        projectId,
        model: request.model,
        payload,
        ids,
        step: 1,
        modelEnum,
        accountEmail: auth.email,
      })
      let step = 1
      const allParts: AntigravityPart[] = []
      const usage: LegUsage = {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
      }
      let lastFinishReason: string | undefined

      while (true) {
        let legResponse: Response
        try {
          legResponse = await fetchImpl(
            `${endpoints.main}/${ANTIGRAVITY_API_VERSION}:generateContent`,
            {
              method: 'POST',
              headers: antigravityHeaders(
                auth.token,
                endpoints,
                getAdditionalHeaders(provider),
              ),
              body: JSON.stringify(envelope),
              signal,
            },
          )
        } catch (error) {
          if (
            signal.aborted ||
            (error instanceof Error && error.name === 'AbortError')
          ) {
            throw new DomainUserAbortError()
          }
          const normalized = this.normalizeError(
            { cause: error, mid_stream: false },
            providerType,
          )
          throw new DomainConnectionError({
            normalized: { ...normalized, kind: 'transport' },
            cause: error,
          })
        }

        if (!legResponse.ok) {
          const errorText = await legResponse.text()
          const normalized = this.normalizeError(
            {
              status: legResponse.status,
              body: errorText,
              headers: legResponse.headers,
            },
            providerType,
          )
          throw new DomainTransportError({
            normalized,
            status: legResponse.status,
            headers: Object.fromEntries(legResponse.headers.entries()),
            raw: { status: legResponse.status, body: errorText },
          })
        }

        const body = (await legResponse.json()) as Record<string, unknown>
        const unwrapped = unwrapAntigravityFrame(
          body,
          this.normalizeError,
          providerType,
        )
        extractUsage(
          unwrapped.usageMetadata as Record<string, number> | undefined,
          usage,
        )
        const candidates = unwrapped.candidates as
          | Array<Record<string, unknown>>
          | undefined
        const candidate = candidates?.[0]
        const candidateContent = candidate?.content as
          | { parts?: AntigravityPart[] }
          | undefined
        if (candidateContent?.parts) {
          allParts.push(...candidateContent.parts)
        }
        const leg = extractContinuation(candidate)
        if (leg.finishReason) lastFinishReason = leg.finishReason
        const legContinuation = continuationRequested(leg)
        if (legContinuation && step < MAX_CONTINUATION_LEGS) {
          step++
          envelope = buildContinuationEnvelope({
            previous: envelope,
            continuationToken: legContinuation,
            ids,
            step,
            modelEnum,
            accountEmail: auth.email,
          })
          continue
        }
        break
      }

      const { content, hadToolCalls } = parseAntigravityParts(allParts)
      if (lastFinishReason === 'SAFETY' || lastFinishReason === 'RECITATION') {
        const normalized = this.normalizeError(
          { finishReason: lastFinishReason },
          providerType,
        )
        throw new DomainTransportError({
          normalized: { ...normalized, kind: 'content_filter' },
          raw: { finishReason: lastFinishReason },
        })
      }

      const message: DomainAssistantContent = {
        id: `msg_antigravity_${Date.now()}`,
        type: 'message',
        role: 'assistant',
        content,
        model: request.model,
        stop_reason: hadToolCalls
          ? 'tool_use'
          : (antigravityFinishReasonToStopReason(lastFinishReason, false) ??
            'end_turn'),
        stop_sequence: null,
        usage: {
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cache_read_input_tokens: usage.cacheReadInputTokens,
          cache_creation_input_tokens: null,
        },
      }
      return { message }
    } catch (error) {
      if (
        error instanceof DomainTransportError ||
        error instanceof DomainUserAbortError
      ) {
        throw error
      }
      const normalized = this.normalizeError(
        { cause: error, mid_stream: false },
        providerType,
      )
      throw new DomainConnectionError({
        normalized: { ...normalized, kind: 'transport' },
        cause: error,
      })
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
    if (!resolved || resolved.config.type !== 'antigravity') return null

    const endpoints = resolveEndpoints(resolved.config)
    const access = await requireAntigravityAccessToken(resolved.config)

    const contents: Array<{
      role: string
      parts: Array<Record<string, unknown>>
    }> = []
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
                  parts.push({ text: String(c.text ?? '') })
                }
              }
            }
          }
        }
      }
      if (parts.length > 0) contents.push({ role, parts })
    }

    const request: Record<string, unknown> = { contents }
    if (options?.system) {
      request.systemInstruction = {
        role: 'user',
        parts: [{ text: withOfficialIdentity(options.system) }],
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
      request.tools = domainToolsToGemini(namedTools as DomainToolDefinition[])
    }

    const tlsFetch = await getAntigravityTlsFetch()
    const projectId = await resolveProjectId(
      resolved,
      endpoints,
      access.token,
      tlsFetch,
    )

    const envelope = {
      project: projectId,
      request,
      model: normalizeModelStringForAPI(model),
      userAgent: 'antigravity',
      requestType: 'agent',
    }

    const defaultUrl = `${endpoints.main}/${ANTIGRAVITY_API_VERSION}:countTokens`
    const url = resolveTokenCountUrl(
      endpoints.main,
      options?.endpoint,
      defaultUrl,
    )
    if (!url) return null
    const response = await tlsFetch(url, {
      method: 'POST',
      headers: antigravityHeaders(
        access.token,
        endpoints,
        getAdditionalHeaders(resolved),
      ),
      body: JSON.stringify(envelope),
    })

    if (TOKEN_COUNT_UNSUPPORTED_STATUSES.has(response.status)) return null
    if (!response.ok) {
      throw new Error(
        `Antigravity token-count endpoint failed: ${response.status} ${await response.text()}`,
      )
    }
    const json = (await response.json()) as {
      response?: { totalTokens?: number }
      totalTokens?: number
    }
    const totalTokens = json.response?.totalTokens ?? json.totalTokens
    if (typeof totalTokens !== 'number') {
      throw new Error(
        'Antigravity token-count endpoint returned no totalTokens',
      )
    }
    return { inputTokens: totalTokens, outputTokens: 0 }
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
    if (r.finishReason === 'SAFETY' || r.finishReason === 'RECITATION') {
      return {
        kind: 'content_filter',
        message: `Google ${r.finishReason}`,
        providerType,
        raw,
      }
    }

    let googleStatus: string | undefined
    let errMessage: string | undefined
    let errorInfoReason: string | undefined
    let appealUrl: string | undefined
    if (r.body) {
      try {
        const parsed =
          typeof r.body === 'string'
            ? (JSON.parse(r.body) as {
                error?: {
                  code?: number
                  status?: string
                  message?: string
                  details?: Array<{
                    reason?: string
                    metadata?: { appeal_url?: string }
                  }>
                }
              })
            : (r.body as {
                error?: {
                  code?: number
                  status?: string
                  message?: string
                  details?: Array<{
                    reason?: string
                    metadata?: { appeal_url?: string }
                  }>
                }
              })
        googleStatus = parsed?.error?.status
        errMessage = parsed?.error?.message
        const info = parsed?.error?.details?.find(d => d.reason)
        errorInfoReason = info?.reason
        appealUrl = info?.metadata?.appeal_url
      } catch {
        // body is not JSON.
      }
    }

    const reclassifyByGoogleStatus = (
      base: NormalizedApiError,
    ): NormalizedApiError => {
      if (errorInfoReason === 'TOS_VIOLATION') {
        // Account-level ban (distinct from VALIDATION_REQUIRED below):
        // only generateContent 403s — control-plane endpoints keep
        // returning 200, so discovery/token refresh can look healthy
        // while every generation is dead.
        return {
          ...base,
          kind: 'auth',
          message:
            `Antigravity account banned for ToS violation (cloudcode-pa).` +
            (appealUrl ? ` Appeal: ${appealUrl}` : ''),
        }
      }
      if (errorInfoReason === 'VALIDATION_REQUIRED') {
        // Re-verification state, NOT a ban — re-login or verify the
        // account in the official client to recover.
        return {
          ...base,
          kind: 'auth',
          message:
            `Antigravity account requires re-verification ` +
            `(VALIDATION_REQUIRED) — re-run the OAuth login or verify the ` +
            `account in the official Antigravity client.`,
        }
      }
      if (
        (googleStatus === 'INVALID_ARGUMENT' ||
          base.kind === 'invalid_request') &&
        errMessage &&
        ANTIGRAVITY_CONTEXT_OVERFLOW_RE.test(errMessage)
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
    const base: NormalizedApiError = {
      kind: 'transport',
      message: errMessage ?? causeMsg,
      providerType,
      raw,
    }
    return reclassifyByGoogleStatus(base)
  },
}
