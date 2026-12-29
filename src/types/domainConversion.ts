/**
 * Conversion functions between provider-neutral domain types and
 * Anthropic wire-format types. These are used at the boundaries:
 *
 * - Inbound:  Wire JSON → domain blocks (in adapters and streaming loop)
 * - Outbound: domain blocks → wire JSON (before API calls)
 * - Persistence: legacy transcripts → domain blocks (on load)
 *
 * No SDK dependency — uses minimal structural types that match the
 * Anthropic JSON wire shapes. The Anthropic adapter casts to SDK types
 * at its own call sites.
 */

// Minimal structural types matching Anthropic JSON wire shapes.
export type WireContentBlock = { type: string; [key: string]: unknown }
export type WireMessage = {
  id: string
  type: string
  role: string
  model: string
  content: WireContentBlock[]
  stop_reason: string | null
  stop_sequence: string | null
  usage: {
    input_tokens: number
    output_tokens: number
    [key: string]: unknown
  }
  input_transformations?: unknown[]
}
export type WireStreamEvent = { type: string; [key: string]: unknown }

import type {
  DomainAssistantContent,
  DomainContentBlock,
  DomainContentDelta,
  DomainReasoningBlock,
  DomainRedactedReasoningBlock,
  DomainStopReason,
  DomainStreamEvent,
  DomainUsage,
  DomainUserContentBlock,
  ProviderState,
} from './domain.js'

// ── Provider-state carrier (Anthropic dialect extension) ───────────

/**
 * Non-Anthropic provider continuation state carried through Anthropic-shaped
 * wire messages (e.g. an Anthropic-dialect client talking to a proxy that
 * fronts Codex or Gemini). Uses the same tagged signature format both proxies
 * emit.
 */
export const PROVIDER_STATE_CARRIER_PREFIX = 'llmproxy.state.v1:'

export function encodeProviderStateCarrier(
  providerState: ProviderState,
): string {
  return (
    PROVIDER_STATE_CARRIER_PREFIX +
    Buffer.from(JSON.stringify(providerState), 'utf8').toString('base64url')
  )
}

export function decodeProviderStateCarrier(
  value: unknown,
): ProviderState | null {
  if (
    typeof value !== 'string' ||
    !value.startsWith(PROVIDER_STATE_CARRIER_PREFIX)
  ) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(
        value.slice(PROVIDER_STATE_CARRIER_PREFIX.length),
        'base64url',
      ).toString('utf8'),
    )
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const out: Record<string, Record<string, unknown>> = {}
    for (const [provider, state] of Object.entries(parsed)) {
      if (!state || typeof state !== 'object' || Array.isArray(state)) {
        return null
      }
      out[provider] = state as Record<string, unknown>
    }
    return Object.keys(out).length > 0 ? (out as ProviderState) : null
  } catch {
    return null
  }
}

function hasCarryableProviderState(
  providerState: ProviderState | undefined,
): providerState is ProviderState {
  if (!providerState) return false
  for (const key in providerState) {
    if (key === 'anthropic') continue
    const state = providerState[key as keyof ProviderState]
    if (state && typeof state === 'object' && Object.keys(state).length > 0) {
      return true
    }
  }
  return false
}

// ── Inbound: Anthropic SDK → Domain ────────────────────────────────

export function anthropicBlockToDomain(
  block: WireContentBlock,
): DomainContentBlock {
  // Thinking signatures stay put: a carrier in thinking.signature is replayed
  // verbatim to the proxy, and decoding it here would make the Anthropic
  // reasoning predicate strip the block before replay.
  const carriedState =
    block.type === 'thinking' || block.type === 'redacted_thinking'
      ? null
      : decodeProviderStateCarrier(block.signature)
  switch (block.type) {
    case 'thinking':
      return {
        type: 'reasoning',
        text: block.thinking as string,
        providerState: {
          anthropic: {
            signature: block.signature as string,
            blockKind: 'thinking',
          },
        },
      }
    case 'redacted_thinking':
      return {
        type: 'redacted_reasoning',
        providerState: {
          anthropic: {
            redactedData: (block.data as string) ?? '',
            blockKind: 'redacted_thinking',
          },
        },
      }
    case 'text':
      return {
        type: 'text',
        text: block.text as string,
        ...(block.citations ? { citations: block.citations } : {}),
        ...(carriedState ? { providerState: carriedState } : {}),
      }
    case 'tool_use':
      return {
        type: 'tool_use',
        id: block.id as string,
        name: block.name as string,
        input: block.input,
        ...(carriedState ? { providerState: carriedState } : {}),
      }
    case 'server_tool_use':
      return {
        type: 'server_tool_use',
        id: block.id as string,
        name: block.name as string,
        input: block.input,
        ...(carriedState ? { providerState: carriedState } : {}),
      }
    default:
      // Passthrough for block types we don't explicitly model.
      // Preserve the full structure as-is (minus a carrier signature field).
      if (carriedState) {
        const { signature: _signature, ...rest } = block
        return {
          ...rest,
          providerState: carriedState,
        } as unknown as DomainContentBlock
      }
      return block as unknown as DomainContentBlock
  }
}

export function anthropicMessageToDomain(
  msg: WireMessage,
): DomainAssistantContent {
  return {
    id: msg.id,
    type: 'message',
    role: 'assistant',
    content: msg.content.map(anthropicBlockToDomain),
    model: msg.model,
    stop_reason: msg.stop_reason as DomainStopReason | null,
    stop_sequence: msg.stop_sequence,
    usage: {
      input_tokens: msg.usage.input_tokens,
      output_tokens: msg.usage.output_tokens,
      ...(msg.usage.cache_creation_input_tokens != null && {
        cache_creation_input_tokens: msg.usage
          .cache_creation_input_tokens as number,
      }),
      ...(msg.usage.cache_read_input_tokens != null && {
        cache_read_input_tokens: msg.usage.cache_read_input_tokens as number,
      }),
      ...(msg.usage.server_tool_use != null && {
        server_tool_use: msg.usage.server_tool_use,
      }),
    },
    ...(Array.isArray(msg.input_transformations)
      ? { input_transformations: msg.input_transformations }
      : {}),
  }
}

// ── Outbound: Domain → Anthropic SDK ───────────────────────────────

export function domainBlockToAnthropic(
  block: DomainContentBlock,
): WireContentBlock | null {
  const blockProviderState = (block as { providerState?: ProviderState })
    .providerState
  let carrier: string | undefined | null = null
  const carrierSignature = (): string | undefined => {
    if (carrier === null) {
      carrier = hasCarryableProviderState(blockProviderState)
        ? encodeProviderStateCarrier(blockProviderState)
        : undefined
    }
    return carrier
  }
  switch (block.type) {
    case 'reasoning': {
      const sig = block.providerState?.anthropic?.signature ?? carrierSignature()
      if (!sig) return null
      return {
        type: 'thinking',
        thinking: block.text,
        signature: sig,
      }
    }
    case 'redacted_reasoning': {
      const data =
        block.providerState?.anthropic?.redactedData ?? carrierSignature()
      if (!data) return null
      return {
        type: 'redacted_thinking',
        data,
      } as WireContentBlock
    }
    case 'text': {
      const signature = carrierSignature()
      return {
        type: 'text',
        text: block.text,
        ...(block.citations ? { citations: block.citations } : {}),
        ...(signature ? { signature } : {}),
      } as WireContentBlock
    }
    case 'tool_use': {
      const signature = carrierSignature()
      return {
        type: 'tool_use',
        id: block.id,
        name: block.name,
        input: block.input,
        ...(signature ? { signature } : {}),
      } as WireContentBlock
    }
    case 'server_tool_use': {
      const signature = carrierSignature()
      return {
        type: 'server_tool_use',
        id: block.id,
        name: block.name,
        input: block.input,
        ...(signature ? { signature } : {}),
      } as WireContentBlock
    }
    case 'server_tool_result':
      return block as unknown as WireContentBlock
    default: {
      const raw = block as unknown as Record<string, unknown>
      if (!raw.providerState) return block as unknown as WireContentBlock
      const { providerState: _ps, ...rest } = raw
      const signature = carrierSignature()
      return (
        signature ? { ...rest, signature } : rest
      ) as WireContentBlock
    }
  }
}

// ── Persistence: Legacy Transcript → Domain ────────────────────────

/**
 * Migrate a legacy (v1) content block from persisted transcripts into
 * a domain block. Handles:
 * - thinking → reasoning (with Anthropic providerState)
 * - thinking + codexReasoningId → reasoning (with OpenAI Responses providerState)
 * - redacted_thinking → redacted_reasoning
 * - all other blocks pass through unchanged
 */
export function legacyBlockToDomain(block: unknown): DomainContentBlock {
  if (!block || typeof block !== 'object') {
    return block as DomainContentBlock
  }

  const b = block as Record<string, unknown>

  if (b.type === 'thinking') {
    const text = typeof b.thinking === 'string' ? b.thinking : ''
    const providerState: ProviderState = {}

    if (typeof b.codexReasoningId === 'string' && b.codexReasoningId) {
      providerState.openaiResponses = {
        reasoningId: b.codexReasoningId,
        ...(typeof b.codexEncryptedContent === 'string' && {
          encryptedContent: b.codexEncryptedContent,
        }),
      }
    } else if (typeof b.signature === 'string' && b.signature) {
      providerState.anthropic = {
        signature: b.signature,
        blockKind: 'thinking',
      }
    }

    return {
      type: 'reasoning',
      text,
      ...(Object.keys(providerState).length > 0 && { providerState }),
    } satisfies DomainReasoningBlock
  }

  if (b.type === 'redacted_thinking') {
    const providerState: ProviderState = {}
    if (typeof b.data === 'string') {
      providerState.anthropic = {
        redactedData: b.data,
        blockKind: 'redacted_thinking',
      }
    }
    return {
      type: 'redacted_reasoning',
      ...(Object.keys(providerState).length > 0 && { providerState }),
    } satisfies DomainRedactedReasoningBlock
  }

  // Already a domain block (reasoning/redacted_reasoning) or a
  // non-reasoning block (text/tool_use/etc.) — pass through.
  return block as DomainContentBlock
}

/**
 * Migrate an entire message's content blocks from legacy format.
 * Only processes blocks that need migration (thinking/redacted_thinking);
 * other blocks pass through unchanged.
 */
export function migrateLegacyContent(content: unknown[]): DomainContentBlock[] {
  return content.map(legacyBlockToDomain)
}

/**
 * Check if content blocks need legacy migration.
 * Returns true if any block uses the old thinking/redacted_thinking types.
 */
export function needsLegacyMigration(content: unknown[]): boolean {
  return content.some(
    b =>
      b &&
      typeof b === 'object' &&
      ((b as { type?: string }).type === 'thinking' ||
        (b as { type?: string }).type === 'redacted_thinking'),
  )
}

/**
 * Normalize reasoning block display text from structured summary.
 *
 * Persisted blocks from interrupted sessions may have stale `text` that
 * does not match the authoritative `providerState.openaiResponses.summary`.
 * This function derives `text` from the summary parts so downstream
 * consumers (terminal UI, web UI) all read the same value.
 */
export function normalizeReasoningContent(
  content: DomainContentBlock[],
): DomainContentBlock[] {
  let changed = false
  const result = content.map(block => {
    if (block.type !== 'reasoning') return block
    const rb = block as DomainReasoningBlock
    const summary = rb.providerState?.openaiResponses?.summary
    if (!Array.isArray(summary) || summary.length === 0) return block
    const derived = summary
      .filter(p => p.text.trim().length > 0)
      .map(p => p.text)
      .join('\n\n')
    if (!derived || derived === rb.text) return block
    changed = true
    return { ...block, text: derived }
  })
  return changed ? result : content
}

// ── User Content: Domain → Anthropic SDK ──────────────────────────

export function domainUserBlockToAnthropic(
  block: DomainUserContentBlock,
): WireContentBlock {
  return block as unknown as WireContentBlock
}

// ── Stream Events: Anthropic SDK → Domain ─────────────────────────

type AnthropicStreamEventConverterState = {
  signaturesByIndex: Map<number, string>
  blockKindsByIndex: Map<number, 'thinking'>
}

function getStreamEventIndex(event: WireStreamEvent): number | undefined {
  if (typeof event.index === 'number') return event.index
  if (typeof event.index === 'string') {
    const index = Number(event.index)
    return Number.isFinite(index) ? index : undefined
  }
  return undefined
}

function isAnthropicSignatureDelta(event: WireStreamEvent): boolean {
  return (
    event.type === 'content_block_delta' &&
    (event.delta as { type?: unknown } | undefined)?.type === 'signature_delta'
  )
}

function providerStateWithAnthropicSignature(
  domainEvent: DomainStreamEvent,
  signature: string,
  blockKind: 'thinking' | undefined,
): DomainStreamEvent {
  if (domainEvent.type !== 'content_block_stop') return domainEvent
  const existingAnthropic = domainEvent.providerState?.anthropic
  const anthropicState =
    existingAnthropic && typeof existingAnthropic === 'object'
      ? (existingAnthropic as Record<string, unknown>)
      : {}
  return {
    ...domainEvent,
    providerState: {
      ...(domainEvent.providerState ?? {}),
      anthropic: {
        ...anthropicState,
        ...(blockKind && { blockKind }),
        signature,
      },
    },
  }
}

export function createAnthropicStreamEventConverter(): (
  event: WireStreamEvent,
) => DomainStreamEvent | null {
  const state: AnthropicStreamEventConverterState = {
    signaturesByIndex: new Map(),
    blockKindsByIndex: new Map(),
  }

  return (event: WireStreamEvent): DomainStreamEvent | null => {
    if (event.type === 'message_start') {
      state.signaturesByIndex.clear()
      state.blockKindsByIndex.clear()
    }

    const index = getStreamEventIndex(event)

    if (event.type === 'content_block_start' && index !== undefined) {
      state.signaturesByIndex.delete(index)
      const wireBlock = event.content_block as { type?: unknown } | undefined
      if (wireBlock?.type === 'thinking') {
        state.blockKindsByIndex.set(index, 'thinking')
      } else {
        state.blockKindsByIndex.delete(index)
      }
    }

    if (isAnthropicSignatureDelta(event)) {
      if (index !== undefined) {
        const delta = event.delta as { signature?: unknown }
        if (typeof delta.signature === 'string') {
          state.signaturesByIndex.set(
            index,
            `${state.signaturesByIndex.get(index) ?? ''}${delta.signature}`,
          )
        }
      }
      return null
    }

    let domainEvent = anthropicStreamEventToDomain(event)

    if (event.type === 'content_block_stop' && index !== undefined) {
      const signature = state.signaturesByIndex.get(index)
      if (signature !== undefined) {
        domainEvent = providerStateWithAnthropicSignature(
          domainEvent,
          signature,
          state.blockKindsByIndex.get(index),
        )
      }
      state.signaturesByIndex.delete(index)
      state.blockKindsByIndex.delete(index)
    }

    if (event.type === 'message_stop') {
      state.signaturesByIndex.clear()
      state.blockKindsByIndex.clear()
    }

    return domainEvent
  }
}

export function anthropicStreamEventToDomain(
  event: WireStreamEvent,
): DomainStreamEvent {
  switch (event.type) {
    case 'message_start':
      return {
        type: 'message_start',
        message: anthropicMessageToDomain(event.message as WireMessage),
      }
    case 'content_block_start':
      return {
        type: 'content_block_start',
        index: event.index as number,
        content_block: anthropicBlockToDomain(
          event.content_block as WireContentBlock,
        ),
      }
    case 'content_block_delta': {
      const d = event.delta as Record<string, unknown>
      let delta: DomainContentDelta | { type: string; [key: string]: unknown }
      switch (d.type) {
        case 'text_delta':
          delta = { type: 'text_delta', text: d.text as string }
          break
        case 'input_json_delta':
          delta = {
            type: 'input_json_delta',
            partial_json: d.partial_json as string,
          }
          break
        case 'thinking_delta':
          delta = { type: 'thinking_delta', thinking: d.thinking as string }
          break
        case 'citations_delta':
          delta = {
            type: 'citations_delta',
            citations: (d as { citation?: unknown }).citation,
          }
          break
        default:
          delta = d as { type: string; [key: string]: unknown }
      }
      return {
        type: 'content_block_delta',
        index: event.index as number,
        delta,
      }
    }
    case 'content_block_stop':
      return {
        type: 'content_block_stop',
        index: event.index as number,
      }
    case 'message_delta':
      return {
        type: 'message_delta',
        delta: {
          stop_reason: (event.delta as Record<string, unknown>)?.stop_reason as
            | DomainStopReason
            | null
            | undefined,
          stop_sequence: (event.delta as Record<string, unknown>)
            ?.stop_sequence as string | null | undefined,
        },
        usage: event.usage as DomainUsage | undefined,
      }
    case 'message_stop':
      return { type: 'message_stop' }
    default:
      return event as unknown as DomainStreamEvent
  }
}
