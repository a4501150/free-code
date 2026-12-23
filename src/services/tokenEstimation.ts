import type {
  DomainContentBlock,
  DomainUsage,
  DomainUserContentBlock,
} from '../types/domain.js'
import type {
  TokenCountMessageParam,
  TokenCountToolParam,
} from './api/adapter.js'
import type { DomainMessageRequest } from './api/domain-transport.js'

export type { TokenCountMessageParam }

import type { Attachment } from '../utils/attachments.js'
import { getModelBetas } from '../utils/betas.js'
import { logError } from '../utils/log.js'
import { normalizeAttachmentForAPI } from '../utils/messages.js'
import { getMainLoopModel } from '../utils/model/model.js'
import { getProviderRegistry } from '../utils/model/providerRegistry.js'
import { jsonStringify } from '../utils/slowOperations.js'
import { getAdapterForModel } from './api/adapters/index.js'
import { resolveProviderForModel } from './api/adapters/resolve.js'
import { withTokenCountVCR } from './vcr.js'

// ── Universal local estimator ───────────────────────────────────────
//
// One content-aware heuristic for every provider. The endpoint path is
// authoritative when available; this estimator covers the fallback path and
// the sync/offline call sites. A per-(provider, model) multiplier learned
// from real response usage corrects the scale after the first request.

// ASCII averages ~3 chars/token; non-ASCII (CJK, emoji) is ~1-2 tokens/char.
// Both constants are deliberately conservative (over-estimate rather than
// under-estimate) so compaction fires before the provider rejects a request.
export const ASCII_TOKENS_PER_CHAR = 0.33
export const NON_ASCII_TOKENS_PER_CHAR = 1.5

// Structural framing a provider re-serializes around messages and tool calls.
export const MESSAGE_OVERHEAD_TOKENS = 5
export const TOOL_CALL_FRAMING_TOKENS = 8
export const TOOL_DEFINITION_FRAMING_TOKENS = 12
export const MEDIA_TOKEN_ESTIMATE = 2000

function rawTextTokens(text: string): number {
  if (!text) return 0
  let tokens = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 127) {
      tokens += ASCII_TOKENS_PER_CHAR
    } else {
      tokens += NON_ASCII_TOKENS_PER_CHAR
      // Count a surrogate pair (e.g. emoji) once.
      if (
        code >= 0xd800 &&
        code <= 0xdbff &&
        i + 1 < text.length &&
        text.charCodeAt(i + 1) >= 0xdc00 &&
        text.charCodeAt(i + 1) <= 0xdfff
      ) {
        i++
      }
    }
  }
  return tokens
}

function rawSystemTokens(
  system: string | ReadonlyArray<{ type?: string; text?: string }> | undefined,
): number {
  if (!system) return 0
  if (typeof system === 'string') return rawTextTokens(system)
  let total = 0
  for (const block of system) {
    if (typeof block === 'string') total += rawTextTokens(block)
    else if (block?.text) total += rawTextTokens(block.text)
  }
  return total
}

function rawToolTokens(tool: TokenCountToolParam): number {
  let total = TOOL_DEFINITION_FRAMING_TOKENS
  if (tool.name) total += rawTextTokens(String(tool.name))
  if (tool.description) total += rawTextTokens(String(tool.description))
  if (tool.input_schema !== undefined) {
    total += rawTextTokens(jsonStringify(tool.input_schema))
  }
  return total
}

function rawToolsTokens(tools: readonly TokenCountToolParam[]): number {
  let total = 0
  for (const tool of tools) total += rawToolTokens(tool)
  return total
}

function rawContentTokens(
  content:
    | string
    | ReadonlyArray<DomainContentBlock | DomainUserContentBlock>
    | undefined,
): number {
  if (!content) return 0
  if (typeof content === 'string') return rawTextTokens(content)
  let total = 0
  for (const block of content) {
    total += rawBlockTokens(
      block as unknown as { type: string; [k: string]: any },
    )
  }
  return total
}

function rawBlockTokens(block: { type: string; [key: string]: any }): number {
  if (typeof block === 'string') return rawTextTokens(block)
  switch (block.type) {
    case 'text':
      return rawTextTokens(block.text ?? '')
    case 'image':
    case 'document':
      // Avoid base64 length math; providers bill media by tile/image, not bytes.
      return MEDIA_TOKEN_ESTIMATE
    case 'tool_result':
      return (
        TOOL_CALL_FRAMING_TOKENS +
        rawContentTokens(block.content as string | DomainUserContentBlock[])
      )
    case 'tool_use':
      return (
        TOOL_CALL_FRAMING_TOKENS +
        rawTextTokens(block.name ?? '') +
        rawTextTokens(jsonStringify(block.input ?? {}))
      )
    case 'reasoning':
      return rawTextTokens(block.text ?? '')
    case 'redacted_reasoning':
      return rawTextTokens(block.providerState?.anthropic?.redactedData ?? '')
    case 'thinking':
      return rawTextTokens(block.thinking ?? '')
    case 'redacted_thinking':
      return rawTextTokens(block.data ?? '')
    default:
      return rawTextTokens(jsonStringify(block))
  }
}

function rawTokenCountMessageTokens(message: TokenCountMessageParam): number {
  return MESSAGE_OVERHEAD_TOKENS + rawContentTokens(message.content as any)
}

function rawRequestTokens({
  messages,
  tools,
  system,
}: {
  messages?: readonly TokenCountMessageParam[]
  tools?: readonly TokenCountToolParam[]
  system?: string | ReadonlyArray<{ type?: string; text?: string }> | undefined
}): number {
  let total = rawSystemTokens(system)
  if (tools) total += rawToolsTokens(tools)
  if (messages) {
    for (const message of messages) {
      total += rawTokenCountMessageTokens(message)
    }
  }
  return total
}

// ── Online calibration ──────────────────────────────────────────────

const CALIBRATION_ALPHA = 0.2
const CALIBRATION_MAX_STEP = 0.15
const CALIBRATION_MIN = 0.3
const CALIBRATION_MAX = 3.0

const calibrationByKey = new Map<string, number>()

function safeMainLoopModel(): string | undefined {
  try {
    return getMainLoopModel()
  } catch {
    return undefined
  }
}

function calibrationKey(model?: string): string | undefined {
  const m = model ?? safeMainLoopModel()
  if (!m) return undefined
  try {
    const resolved = getProviderRegistry().getProviderForModel(m)
    if (resolved) {
      return `${resolved.providerName}:${resolved.model.id}`.toLowerCase()
    }
  } catch {
    // Registry unavailable (tests, early boot) — fall back to the model string.
  }
  return m.toLowerCase()
}

export function getTokenCalibrationMultiplier(model?: string): number {
  const key = calibrationKey(model)
  if (!key) return 1
  return calibrationByKey.get(key) ?? 1
}

export function resetTokenCalibration(): void {
  calibrationByKey.clear()
}

/**
 * Learn a scale multiplier from a real response's prompt usage.
 *
 * `rawEstimatedTokens` must be the uncalibrated estimator output for the
 * exact request that produced the response (system + tools + messages).
 * The first valid sample sets the multiplier directly (clamped); later
 * samples update via an EMA with a per-step cap so one outlier cannot
 * poison the session.
 */
export function recordRequestTokenCalibration({
  model,
  rawEstimatedTokens,
  usage,
}: {
  model?: string
  rawEstimatedTokens: number
  usage: Pick<
    DomainUsage,
    'input_tokens' | 'cache_creation_input_tokens' | 'cache_read_input_tokens'
  >
}): void {
  if (!(rawEstimatedTokens > 0)) return
  const actual =
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  if (!(actual > 0)) return

  const key = calibrationKey(model)
  if (!key) return

  const rawTarget = Math.min(
    CALIBRATION_MAX,
    Math.max(CALIBRATION_MIN, actual / rawEstimatedTokens),
  )
  const old = calibrationByKey.get(key)
  if (old === undefined) {
    calibrationByKey.set(key, rawTarget)
    return
  }

  const dampedTarget = Math.max(old * 0.5, Math.min(rawTarget, old * 2))
  let next = old * (1 - CALIBRATION_ALPHA) + dampedTarget * CALIBRATION_ALPHA
  if (next > old + CALIBRATION_MAX_STEP) next = old + CALIBRATION_MAX_STEP
  if (next < old - CALIBRATION_MAX_STEP) next = old - CALIBRATION_MAX_STEP
  calibrationByKey.set(
    key,
    Math.min(CALIBRATION_MAX, Math.max(CALIBRATION_MIN, next)),
  )
}

function applyCalibration(rawTokens: number, model?: string): number {
  if (!(rawTokens > 0)) return 0
  return rawTokens * getTokenCalibrationMultiplier(model)
}

// ── Public synchronous estimator API ────────────────────────────────

export function roughTokenCountEstimation(
  content: string,
  bytesPerToken: number = 4,
): number {
  if (bytesPerToken !== 4) {
    return Math.round(
      applyCalibration(content.length / bytesPerToken, undefined),
    )
  }
  return Math.round(applyCalibration(rawTextTokens(content), undefined))
}

/**
 * Returns an estimated bytes-per-token ratio for a given file extension.
 * Dense JSON has many single-character tokens (`{`, `}`, `:`, `,`, `"`)
 * which makes the real ratio closer to 2 rather than the default 4.
 */
function bytesPerTokenForFileType(fileExtension: string): number {
  switch (fileExtension) {
    case 'json':
    case 'jsonl':
    case 'jsonc':
      return 2
    default:
      return 4
  }
}

export function roughTokenCountEstimationForFileType(
  content: string,
  fileExtension: string,
): number {
  return roughTokenCountEstimation(
    content,
    bytesPerTokenForFileType(fileExtension),
  )
}

export function roughTokenCountEstimationForBlock(
  block:
    | string
    | DomainContentBlock
    | DomainUserContentBlock
    | { type: string; [key: string]: any },
  model?: string,
): number {
  const raw =
    typeof block === 'string'
      ? rawTextTokens(block)
      : rawBlockTokens(block as { type: string; [key: string]: any })
  return Math.round(applyCalibration(raw, model))
}

export function roughTokenCountEstimationForMessages(
  messages: readonly {
    type: string
    message?: { content?: unknown }
    attachment?: Attachment
  }[],
  model?: string,
): number {
  let rawTotal = 0
  for (const message of messages) {
    rawTotal += rawMessageTokens(message)
  }
  return Math.round(applyCalibration(rawTotal, model))
}

function rawMessageTokens(message: {
  type: string
  subtype?: string
  message?: { content?: unknown }
  attachment?: Attachment
  content?: unknown
}): number {
  if (
    (message.type === 'assistant' || message.type === 'user') &&
    message.message?.content
  ) {
    return (
      MESSAGE_OVERHEAD_TOKENS +
      rawContentTokens(
        message.message.content as
          | string
          | DomainContentBlock[]
          | DomainUserContentBlock[]
          | undefined,
      )
    )
  }

  if (message.type === 'attachment' && message.attachment) {
    const userMessages = normalizeAttachmentForAPI(message.attachment)
    let total = 0
    for (const userMsg of userMessages) {
      total +=
        MESSAGE_OVERHEAD_TOKENS +
        rawContentTokens(userMsg.message.content as any)
    }
    return total
  }

  // Local-command messages carry their injected content on `content` (a
  // string rendered into the transcript for the model's next turn). Without
  // this branch the `/context` category view reports 0 tokens for every
  // `<local-command-stdout>` payload, which misrepresents context fill
  // especially after running custom slash commands whose output is large.
  if (
    message.type === 'system' &&
    message.subtype === 'local_command' &&
    typeof message.content === 'string'
  ) {
    return rawTextTokens(message.content)
  }

  return 0
}

/**
 * Estimator over a provider-neutral request shape (system + tools + messages).
 * Used as the fallback path and by the calibration recorder.
 */
export function estimateRequestTokens(
  request: {
    messages?: readonly TokenCountMessageParam[]
    tools?: readonly TokenCountToolParam[]
    system?:
      | string
      | ReadonlyArray<{ type?: string; text?: string }>
      | undefined
  },
  options?: { model?: string; calibrate?: boolean },
): number {
  const raw = rawRequestTokens(request)
  if (options?.calibrate === false) return raw
  return Math.round(applyCalibration(raw, options?.model))
}

/**
 * Raw (uncalibrated) estimator over the exact outgoing domain request.
 * Captured right before send so the calibration ratio compares like with like.
 */
export function estimateDomainRequestTokensRaw(
  request: Pick<DomainMessageRequest, 'messages' | 'tools' | 'system'>,
): number {
  return rawRequestTokens({
    messages: request.messages as unknown as TokenCountMessageParam[],
    tools: request.tools as unknown as TokenCountToolParam[],
    system: request.system,
  })
}

// ── Endpoint counting with negative cache / cooldown ────────────────

const ENDPOINT_COOLDOWN_MS = 60_000

type EndpointState = {
  unsupported?: boolean
  cooldownUntil?: number
}

const endpointStates = new Map<string, EndpointState>()
const fallbackLogged = new Set<string>()

export function resetTokenCountEndpointState(): void {
  endpointStates.clear()
  fallbackLogged.clear()
}

function endpointStateKey(
  providerName: string,
  config: {
    type: string
    baseUrl?: string
    tokenCountEndpoint?: string
  },
): string {
  return [
    providerName.toLowerCase(),
    config.type,
    config.baseUrl ?? '',
    config.tokenCountEndpoint ?? '',
  ].join('|')
}

function fallbackEstimate(
  messages: TokenCountMessageParam[],
  tools: TokenCountToolParam[],
  system: string | undefined,
  model: string,
): number {
  return estimateRequestTokens(
    { messages, tools, ...(system !== undefined && { system }) },
    { model },
  )
}

export async function countTokensWithAPI(
  content: string,
): Promise<number | null> {
  if (!content) {
    return 0
  }

  const message: TokenCountMessageParam = {
    role: 'user',
    content: content,
  }

  return countMessagesTokensWithAPI([message], [])
}

/**
 * Per-provider token counting.
 *
 * Tries the provider's count endpoint (configured `tokenCountEndpoint` or
 * the wire-protocol default). When the endpoint is definitively absent the
 * provider entry is negative-cached for the session; transient failures use
 * a short cooldown. Both paths fall back to the calibrated universal
 * estimator, so this function always returns a usable count.
 */
export async function countMessagesTokensWithAPI(
  messages: TokenCountMessageParam[],
  tools: TokenCountToolParam[],
  options?: {
    model?: string
    system?: string
  },
): Promise<number | null> {
  return withTokenCountVCR(
    messages,
    tools,
    async () => {
      let model = options?.model
      try {
        model = model ?? getMainLoopModel()
      } catch (error) {
        logError(error)
        model = ''
      }
      if (!model) {
        return null
      }

      const fallback = () =>
        fallbackEstimate(messages, tools, options?.system, model)

      let stateKey: string | undefined
      try {
        const provider = resolveProviderForModel(model)
        stateKey = endpointStateKey(provider.providerName, provider.config)
        const state = endpointStates.get(stateKey)
        const now = Date.now()
        if (
          state?.unsupported ||
          (state?.cooldownUntil !== undefined && state.cooldownUntil > now)
        ) {
          return fallback()
        }

        const adapter = getAdapterForModel(model)
        const betas = getModelBetas(model)
        const breakdown = await adapter.countTokens(messages, tools, model, {
          betas,
          system: options?.system,
          endpoint: provider.config.tokenCountEndpoint,
        })
        if (breakdown) {
          return (
            breakdown.inputTokens +
            (breakdown.cacheReadTokens ?? 0) +
            (breakdown.cacheWriteTokens ?? 0)
          )
        }

        // Definitive absence: do not retry for the rest of this session.
        endpointStates.set(stateKey, { unsupported: true })
        if (!fallbackLogged.has(stateKey)) {
          fallbackLogged.add(stateKey)
          logError(
            new Error(
              `Token-count endpoint unavailable for ${stateKey}; using calibrated local estimator`,
            ),
          )
        }
        return fallback()
      } catch (error) {
        if (stateKey) {
          endpointStates.set(stateKey, {
            cooldownUntil: Date.now() + ENDPOINT_COOLDOWN_MS,
          })
          if (!fallbackLogged.has(stateKey)) {
            fallbackLogged.add(stateKey)
            logError(error)
          }
        } else {
          logError(error)
        }
        return fallback()
      }
    },
    options,
  )
}
