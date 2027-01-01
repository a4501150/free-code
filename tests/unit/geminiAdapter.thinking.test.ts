/**
 * Unit tests: Gemini thinking config and thought-signature round-trip.
 *
 * Gemini 3 rejects multi-step function calling when a thought signature is
 * missing, so signatures must survive the response → history → request loop
 * verbatim and on the same part they arrived with.
 */
import { describe, test, expect, mock } from 'bun:test'

// Vertex requests use a GCP token unless the provider supplies one.
mock.module('google-auth-library', () => ({
  GoogleAuth: class {
    async getClient() {
      return {
        getRequestHeaders: async () => ({ Authorization: 'Bearer test-token' }),
      }
    }
    async getProjectId() {
      return 'test-project'
    }
  },
}))

const { geminiAdapter } =
  await import('../../src/services/api/adapters/gemini-adapter-impl.js')
const { deriveCapabilities, initProviderRegistry, resetProviderRegistry } =
  await import('../../src/utils/model/providerRegistry.js')
const { resolveGoogleAccessToken } =
  await import('../../src/services/api/adapters/googleAuth.js')
type ProviderConfig = import('../../src/utils/settings/types.js').ProviderConfig
type DomainMessageRequest =
  import('../../src/services/api/domain-transport.js').DomainMessageRequest
type DomainStreamEvent = import('../../src/types/domain.js').DomainStreamEvent

const testConfig = {
  type: 'gemini',
  baseUrl: 'http://localhost:9999/v1',
  models: [{ id: 'gemini-3-pro' }],
  auth: {
    active: 'gcp',
    gcp: { projectId: 'test-project', region: 'us-central1' },
  },
} as unknown as ProviderConfig

function makeRequest(
  overrides?: Partial<DomainMessageRequest>,
): DomainMessageRequest {
  return {
    model: 'gemini-3-pro',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    maxTokens: 1024,
    ...overrides,
  } as DomainMessageRequest
}

function sseResponse(chunks: unknown[]): Response {
  const body = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('')
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function capturedBody(
  request: DomainMessageRequest,
  effortLevels?: string[],
): Promise<Record<string, unknown>> {
  let captured: Record<string, unknown> = {}
  const fetchOverride = (async (_url: string, init: RequestInit) => {
    captured = JSON.parse(init.body as string)
    return sseResponse([{ candidates: [{ finishReason: 'STOP' }] }])
  }) as unknown as typeof globalThis.fetch

  const streaming = await geminiAdapter.createStream(
    {
      providerName: 'test',
      config: testConfig,
      model: { id: request.model, ...(effortLevels && { effortLevels }) },
    },
    request,
    new AbortController().signal,
    fetchOverride,
  )
  for await (const _ of streaming.stream) {
    // drain
  }
  return captured
}

async function collectEvents(chunks: unknown[]): Promise<DomainStreamEvent[]> {
  const fetchOverride = (async () =>
    sseResponse(chunks)) as unknown as typeof globalThis.fetch
  const streaming = await geminiAdapter.createStream(
    { providerName: 'test', config: testConfig },
    makeRequest(),
    new AbortController().signal,
    fetchOverride,
  )
  const out: DomainStreamEvent[] = []
  for await (const event of streaming.stream) out.push(event)
  return out
}

function textPart(text: string, extra?: Record<string, unknown>) {
  return { candidates: [{ content: { parts: [{ text, ...extra }] } }] }
}

describe('gemini request: thinkingConfig', () => {
  test('adaptive thinking maps effort to a thinkingLevel', async () => {
    const body = await capturedBody(
      makeRequest({
        thinking: { type: 'adaptive' },
        outputConfig: { effort: 'low' },
      }),
    )
    expect(
      (body.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ includeThoughts: true, thinkingLevel: 'low' })
  })

  test('effort levels above high clamp to high', async () => {
    for (const effort of ['high', 'xhigh', 'max']) {
      const body = await capturedBody(
        makeRequest({
          thinking: { type: 'adaptive' },
          outputConfig: { effort },
        }),
      )
      const config = (body.generationConfig as Record<string, unknown>)
        .thinkingConfig as Record<string, unknown>
      expect(config.thinkingLevel).toBe('high')
    }
  })

  test('an explicit budget maps onto a thinking level (Gemini 4 rejects thinkingBudget)', async () => {
    const body = await capturedBody(
      makeRequest({ thinking: { type: 'enabled', budgetTokens: 2048 } }),
    )
    expect(
      (body.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ includeThoughts: true, thinkingLevel: 'low' })
  })

  test('a declared effort level wins over the default max thinking budget', async () => {
    const body = await capturedBody(
      makeRequest({
        model: 'gemini-4-neon-high',
        thinking: { type: 'enabled', budgetTokens: 1000 },
        outputConfig: { effort: 'high' },
      }),
      ['low', 'medium', 'high'],
    )
    expect(
      (body.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ includeThoughts: true, thinkingLevel: 'high' })
  })

  test('a budget-derived level is clamped to the model declared effort levels', async () => {
    const body = await capturedBody(
      makeRequest({
        model: 'gemini-4-neon-high',
        thinking: { type: 'enabled', budgetTokens: 65535 },
      }),
      ['low', 'medium', 'high'],
    )
    expect(
      (body.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ includeThoughts: true, thinkingLevel: 'high' })
  })

  test('xhigh is preserved only for models that support it', async () => {
    const neon = await capturedBody(
      makeRequest({
        model: 'gemini-4-neon',
        thinking: { type: 'adaptive' },
        outputConfig: { effort: 'xhigh' },
      }),
    )
    expect(
      (neon.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ includeThoughts: true, thinkingLevel: 'xhigh' })

    const carbon = await capturedBody(
      makeRequest({
        model: 'gemini-4-carbon',
        thinking: { type: 'enabled', budgetTokens: 65535 },
      }),
    )
    expect(
      (carbon.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ includeThoughts: true, thinkingLevel: 'high' })
  })

  // Sending thinkingLevel and thinkingBudget together is an error.
  test('never sends both a level and a budget', async () => {
    const adaptive = await capturedBody(
      makeRequest({
        thinking: { type: 'adaptive' },
        outputConfig: { effort: 'medium' },
      }),
    )
    const budgeted = await capturedBody(
      makeRequest({ thinking: { type: 'enabled', budgetTokens: 1000 } }),
    )
    for (const body of [adaptive, budgeted]) {
      const config = (body.generationConfig as Record<string, unknown>)
        .thinkingConfig as Record<string, unknown>
      expect('thinkingLevel' in config && 'thinkingBudget' in config).toBe(
        false,
      )
    }
  })

  test('disabled thinking sends a zero budget', async () => {
    const body = await capturedBody(
      makeRequest({ thinking: { type: 'disabled' } }),
    )
    expect(
      (body.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ thinkingBudget: 0, includeThoughts: false })
  })

  test('disabled thinking omits thinkingConfig on Gemini 4 models', async () => {
    for (const model of [
      'gemini-4-neon-high',
      'gemini-4-carbon',
      'gemini-helium',
    ]) {
      const body = await capturedBody(
        makeRequest({ model, thinking: { type: 'disabled' } }),
      )
      expect(
        (body.generationConfig as Record<string, unknown>)?.thinkingConfig,
      ).toBeUndefined()
    }
  })

  test('no thinkingConfig when thinking was not requested', async () => {
    const body = await capturedBody(makeRequest())
    expect(
      (body.generationConfig as Record<string, unknown>)?.thinkingConfig,
    ).toBeUndefined()
  })
})

describe('gemini stream: thought parts', () => {
  test('a thought part becomes a reasoning block, not answer text', async () => {
    const events = await collectEvents([
      textPart('let me think', { thought: true }),
      textPart('the answer'),
      { candidates: [{ finishReason: 'STOP' }] },
    ])

    const starts = events.filter(e => e.type === 'content_block_start')
    expect(starts.map(e => (e.content_block as { type: string }).type)).toEqual(
      ['reasoning', 'text'],
    )

    const deltas = events.filter(e => e.type === 'content_block_delta')
    expect(deltas[0]?.delta).toMatchObject({
      type: 'thinking_delta',
      thinking: 'let me think',
    })
    expect(deltas[1]?.delta).toMatchObject({
      type: 'text_delta',
      text: 'the answer',
    })
  })

  test('consecutive thought parts stay in one reasoning block', async () => {
    const events = await collectEvents([
      textPart('first ', { thought: true }),
      textPart('second', { thought: true }),
      { candidates: [{ finishReason: 'STOP' }] },
    ])
    expect(events.filter(e => e.type === 'content_block_start')).toHaveLength(1)
    expect(events.filter(e => e.type === 'content_block_delta')).toHaveLength(2)
  })

  test('a thought signature lands on the block it closed', async () => {
    const events = await collectEvents([
      textPart('reasoned', { thought: true, thoughtSignature: 'sig-1' }),
      { candidates: [{ finishReason: 'STOP' }] },
    ])
    const stop = events.find(e => e.type === 'content_block_stop')
    expect(stop?.providerState).toEqual({
      gemini: { thoughtSignature: 'sig-1' },
    })
  })

  // Gemini can attach a signature to a part with no text at all.
  test('a signature on an empty text part is still captured', async () => {
    const events = await collectEvents([
      textPart('', { thoughtSignature: 'sig-empty' }),
      { candidates: [{ finishReason: 'STOP' }] },
    ])
    const stop = events.find(e => e.type === 'content_block_stop')
    expect(stop?.providerState).toEqual({
      gemini: { thoughtSignature: 'sig-empty' },
    })
  })

  test('a signature on a function call lands on the tool_use block', async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: { name: 'Read', args: { path: 'a.ts' } },
                  thoughtSignature: 'sig-fc',
                },
              ],
            },
          },
        ],
      },
      { candidates: [{ finishReason: 'STOP' }] },
    ])
    const stop = events.find(e => e.type === 'content_block_stop')
    expect(stop?.providerState).toEqual({
      gemini: { thoughtSignature: 'sig-fc' },
    })
  })

  test('no providerState when no signature arrived', async () => {
    const events = await collectEvents([
      textPart('plain'),
      { candidates: [{ finishReason: 'STOP' }] },
    ])
    const stop = events.find(e => e.type === 'content_block_stop')
    expect(stop?.providerState).toBeUndefined()
  })

  test('skips trailing empty text part with no thoughtSignature after functionCall', async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: { name: 'Bash', args: { command: 'ls' } },
                  thoughtSignature: 'sig-fc',
                },
              ],
            },
          },
        ],
      },
      {
        candidates: [
          { content: { parts: [{ text: '' }] }, finishReason: 'STOP' },
        ],
        usageMetadata: {
          promptTokenCount: 10000,
          cachedContentTokenCount: 8000,
          candidatesTokenCount: 40,
        },
      },
    ])
    const starts = events.filter(e => e.type === 'content_block_start')
    expect(starts.map(e => (e.content_block as { type: string }).type)).toEqual(
      ['tool_use'],
    )
    const delta = events.find(e => e.type === 'message_delta') as {
      delta?: { stop_reason?: string }
      usage?: {
        input_tokens?: number
        output_tokens?: number
        cache_read_input_tokens?: number
      }
    }
    expect(delta.delta?.stop_reason).toBe('tool_use')
    expect(delta.usage).toMatchObject({
      input_tokens: 2000,
      output_tokens: 40,
      cache_read_input_tokens: 8000,
    })
  })

  test('does not clobber cachedContentTokenCount when a later chunk omits it', async () => {
    const events = await collectEvents([
      {
        candidates: [{ content: { parts: [{ text: 'hello' }] } }],
        usageMetadata: {
          promptTokenCount: 50000,
          cachedContentTokenCount: 45000,
          candidatesTokenCount: 10,
        },
      },
      {
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 50000,
          candidatesTokenCount: 25,
        },
      },
    ])
    const delta = events.find(e => e.type === 'message_delta') as {
      usage?: {
        input_tokens?: number
        output_tokens?: number
        cache_read_input_tokens?: number
      }
    }
    expect(delta.usage).toMatchObject({
      input_tokens: 5000,
      output_tokens: 25,
      cache_read_input_tokens: 45000,
    })
  })

  test('counts thinking tokens as output and tool-use prompt tokens as input', async () => {
    const events = await collectEvents([
      {
        candidates: [{ content: { parts: [{ text: 'visible' }] } }],
        usageMetadata: {
          promptTokenCount: 10000,
          toolUsePromptTokenCount: 250,
          cachedContentTokenCount: 8000,
          candidatesTokenCount: 40,
          thoughtsTokenCount: 360,
        },
      },
      { candidates: [{ finishReason: 'STOP' }] },
    ])
    const delta = events.find(e => e.type === 'message_delta') as {
      usage?: {
        input_tokens?: number
        output_tokens?: number
        cache_read_input_tokens?: number
      }
    }
    expect(delta.usage).toMatchObject({
      input_tokens: 2250,
      output_tokens: 400,
      cache_read_input_tokens: 8000,
    })
  })

  test('keeps thoughtsTokenCount when a later chunk omits it', async () => {
    const events = await collectEvents([
      {
        candidates: [{ content: { parts: [{ text: 'thinking' }] } }],
        usageMetadata: {
          promptTokenCount: 100,
          toolUsePromptTokenCount: 50,
          candidatesTokenCount: 10,
          thoughtsTokenCount: 300,
        },
      },
      {
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 100,
          candidatesTokenCount: 25,
        },
      },
    ])
    const delta = events.find(e => e.type === 'message_delta') as {
      usage?: { input_tokens?: number; output_tokens?: number }
    }
    expect(delta.usage).toMatchObject({
      input_tokens: 150,
      output_tokens: 325,
    })
  })

  test('preserves MAX_TOKENS finishReason as max_tokens stop_reason', async () => {
    const events = await collectEvents([
      textPart('partial output'),
      { candidates: [{ finishReason: 'MAX_TOKENS' }] },
    ])
    const delta = events.find(e => e.type === 'message_delta') as {
      delta?: { stop_reason?: string }
    }
    expect(delta.delta?.stop_reason).toBe('max_tokens')
  })
})

describe('gemini outbound: thought-signature replay', () => {
  async function partsFor(content: unknown[]) {
    const body = await capturedBody(
      makeRequest({
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'go' }] },
          { role: 'assistant', content: content as never },
        ],
      }),
    )
    const contents = body.contents as Array<{
      parts: Record<string, unknown>[]
    }>
    return contents[1]!.parts
  }

  test('a signature replays on the function-call part it came from', async () => {
    const parts = await partsFor([
      {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'Read',
        input: { path: 'a.ts' },
        providerState: { gemini: { thoughtSignature: 'sig-fc' } },
      },
    ])
    expect(parts[0]).toEqual({
      functionCall: { name: 'Read', args: { path: 'a.ts' } },
      thoughtSignature: 'sig-fc',
    })
  })

  test('a signature replays on a text part', async () => {
    const parts = await partsFor([
      {
        type: 'text',
        text: 'answer',
        providerState: { gemini: { thoughtSignature: 'sig-text' } },
      },
    ])
    expect(parts[0]).toEqual({ text: 'answer', thoughtSignature: 'sig-text' })
  })

  test('reasoning replays as a thought part carrying its signature', async () => {
    const parts = await partsFor([
      {
        type: 'reasoning',
        text: 'because',
        providerState: { gemini: { thoughtSignature: 'sig-th' } },
      },
    ])
    expect(parts[0]).toEqual({
      text: 'because',
      thought: true,
      thoughtSignature: 'sig-th',
    })
  })

  // In a parallel batch only the first function call carries a signature, and
  // moving it to another call is explicitly invalid.
  test('only the part that had a signature gets one back', async () => {
    const parts = await partsFor([
      {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'Read',
        input: {},
        providerState: { gemini: { thoughtSignature: 'sig-1' } },
      },
      { type: 'tool_use', id: 'toolu_2', name: 'Grep', input: {} },
    ])
    expect(parts[0]!.thoughtSignature).toBe('sig-1')
    expect(parts[1]!.thoughtSignature).toBeUndefined()
  })

  test('part order is preserved', async () => {
    const parts = await partsFor([
      {
        type: 'reasoning',
        text: 'plan',
        providerState: { gemini: { thoughtSignature: 's1' } },
      },
      { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
      { type: 'text', text: 'done' },
    ])
    expect(parts.map(p => Object.keys(p)[0])).toEqual([
      'text',
      'functionCall',
      'text',
    ])
    expect(parts[0]).toMatchObject({ thought: true })
  })

  test('another provider\u2019s state does not become a thought signature', async () => {
    const parts = await partsFor([
      {
        type: 'text',
        text: 'answer',
        providerState: { anthropic: { signature: 'sig-anthropic' } },
      },
    ])
    expect(parts[0]).toEqual({ text: 'answer' })
  })
})

describe('gemini non-streaming: thought parts', () => {
  async function contentFor(parts: unknown[]) {
    const fetchOverride = (async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof globalThis.fetch

    const result = await geminiAdapter.createMessage(
      { providerName: 'test', config: testConfig },
      makeRequest(),
      new AbortController().signal,
      fetchOverride,
    )
    return result.message.content as unknown as Array<Record<string, unknown>>
  }

  test('thought parts become reasoning blocks with their signature', async () => {
    const content = await contentFor([
      { text: 'thinking', thought: true, thoughtSignature: 'sig-1' },
      { text: 'answer' },
    ])
    expect(content[0]).toEqual({
      type: 'reasoning',
      text: 'thinking',
      providerState: { gemini: { thoughtSignature: 'sig-1' } },
    })
    expect(content[1]).toEqual({ type: 'text', text: 'answer' })
  })

  test('a function call keeps its signature', async () => {
    const content = await contentFor([
      {
        functionCall: { name: 'Read', args: { path: 'a.ts' } },
        thoughtSignature: 'sig-fc',
      },
    ])
    expect(content[0]).toMatchObject({
      type: 'tool_use',
      name: 'Read',
      providerState: { gemini: { thoughtSignature: 'sig-fc' } },
    })
  })

  test('an empty text part carrying only a signature is kept', async () => {
    const content = await contentFor([{ text: '', thoughtSignature: 'sig-e' }])
    expect(content).toHaveLength(1)
    expect(content[0]).toMatchObject({
      type: 'text',
      providerState: { gemini: { thoughtSignature: 'sig-e' } },
    })
  })

  test('usage includes thinking output and tool-use prompt tokens', async () => {
    const fetchOverride = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' },
          ],
          usageMetadata: {
            promptTokenCount: 1000,
            toolUsePromptTokenCount: 50,
            cachedContentTokenCount: 200,
            candidatesTokenCount: 10,
            thoughtsTokenCount: 90,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof globalThis.fetch

    const result = await geminiAdapter.createMessage(
      { providerName: 'test', config: testConfig },
      makeRequest(),
      new AbortController().signal,
      fetchOverride,
    )
    expect(result.message.usage).toMatchObject({
      input_tokens: 850,
      output_tokens: 100,
      cache_read_input_tokens: 200,
    })
  })
})

describe('gemini outbound: functionResponse turn splitting', () => {
  type GeminiContent = { role: string; parts: Record<string, unknown>[] }

  async function contentsFor(messages: DomainMessageRequest['messages']) {
    const body = await capturedBody(makeRequest({ messages }))
    return body.contents as GeminiContent[]
  }

  test('splits trailing text after tool_result into a separate user turn', async () => {
    const contents = await contentsFor([
      { role: 'user', content: [{ type: 'text', text: 'check file' }] },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: 'Read',
            input: { path: 'a.ts' },
          },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' },
          { type: 'text', text: 'CRITICAL: Respond with TEXT ONLY.' },
        ],
      },
    ])

    expect(contents).toHaveLength(4)
    expect(contents[2]).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { name: 'Read', response: { content: 'ok' } } },
      ],
    })
    expect(contents[3]).toEqual({
      role: 'user',
      parts: [{ text: 'CRITICAL: Respond with TEXT ONLY.' }],
    })
  })

  test('keeps parallel tool_results together and moves trailing text and image to the next user turn', async () => {
    const contents = await contentsFor([
      { role: 'user', content: [{ type: 'text', text: 'go' }] },
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
          { type: 'tool_use', id: 'toolu_2', name: 'Bash', input: {} },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'r1' },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'r2' },
          { type: 'text', text: '<system-reminder>note</system-reminder>' },
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/png',
              data: 'AAAA',
            },
          },
        ],
      },
    ])

    expect(contents).toHaveLength(4)
    expect(contents[2]).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { name: 'Read', response: { content: 'r1' } } },
        { functionResponse: { name: 'Bash', response: { content: 'r2' } } },
      ],
    })
    expect(contents[3]).toEqual({
      role: 'user',
      parts: [
        { text: '<system-reminder>note</system-reminder>' },
        { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
      ],
    })
  })

  test('does not split pure functionResponse or leading-text user turns', async () => {
    const contents = await contentsFor([
      { role: 'user', content: [{ type: 'text', text: 'go' }] },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'r1' },
        ],
      },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: {} }],
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'note before result' },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'r2' },
        ],
      },
    ])

    expect(contents).toHaveLength(5)
    expect(contents[2]!.parts).toHaveLength(1)
    expect(contents[4]!.parts).toHaveLength(2)
  })

  test('splits mid-history turns the same way to keep cached prefixes byte-stable', async () => {
    const contents = await contentsFor([
      { role: 'user', content: [{ type: 'text', text: 'go' }] },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'r1' },
          { type: 'text', text: 'mid-turn note' },
        ],
      },
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'acknowledged' }],
      },
      { role: 'user', content: [{ type: 'text', text: 'next' }] },
    ])

    expect(contents.map(c => c.role)).toEqual([
      'user',
      'model',
      'user',
      'user',
      'model',
      'user',
    ])
    expect(contents[2]!.parts).toEqual([
      { functionResponse: { name: 'Read', response: { content: 'r1' } } },
    ])
    expect(contents[3]!.parts).toEqual([{ text: 'mid-turn note' }])
  })
})

describe('gemini session propagation', () => {
  test('includes session_id in the generateContent body for implicit cache affinity', async () => {
    const body = await capturedBody(makeRequest())
    expect(typeof body.session_id).toBe('string')
    expect((body.session_id as string).length).toBeGreaterThan(0)
  })

  test('cacheKey drives the Vertex session_id while conversationId stays metadata', async () => {
    const body = await capturedBody(
      makeRequest({
        cacheKey: 'fork-parent-cache',
        conversationId: 'fork-conversation',
      }),
    )
    expect(body.session_id).toBe('fork-parent-cache')
  })
})

describe('gemini API-key routing', () => {
  const model = {
    id: 'gemini-4-neon-high',
    additionalHeaders: { 'User-Agent': 'test-client/1.0' },
  }
  const config: ProviderConfig = {
    type: 'gemini',
    baseUrl: 'http://localhost:9999/v1beta/',
    auth: { active: 'apiKey', apiKey: { key: 'test-key' } },
    models: [model],
  }
  const provider = { providerName: 'studio', config, model }

  function checkHeaders(init: RequestInit) {
    const headers = new Headers(init.headers)
    expect(headers.get('x-goog-api-key')).toBe('test-key')
    expect(headers.has('authorization')).toBe(false)
    expect(headers.get('user-agent')).toBe('test-client/1.0')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('session-id')).toBeTruthy()
  }

  test('streams from the configured base without a Vertex project or session field', async () => {
    const fetch = mock(async (_url: string, _init: RequestInit) =>
      sseResponse([{ candidates: [{ finishReason: 'STOP' }] }]),
    )
    const streaming = await geminiAdapter.createStream(
      provider,
      makeRequest({ model: model.id }),
      new AbortController().signal,
      fetch as unknown as typeof globalThis.fetch,
    )
    streaming.release()
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe(
      'http://localhost:9999/v1beta/models/gemini-4-neon-high:streamGenerateContent?alt=sse',
    )
    checkHeaders(init)
    expect(JSON.parse(init.body as string)).not.toHaveProperty('session_id')
  })

  test('defaults to Google AI Studio and accepts a catalog model name', async () => {
    const fetch = mock(async (_url: string, _init: RequestInit) =>
      Response.json(textPart('answer')),
    )
    await geminiAdapter.createMessage(
      { ...provider, config: { ...config, baseUrl: undefined } },
      makeRequest({ model: `models/${model.id}` }),
      new AbortController().signal,
      fetch as unknown as typeof globalThis.fetch,
    )
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon-high:generateContent',
    )
    checkHeaders(init)
    expect(JSON.parse(init.body as string)).not.toHaveProperty('session_id')
  })

  test('counts tools and system instructions in a nested generation request', async () => {
    const original = globalThis.fetch
    const fetch = mock(async (_url: string, _init: RequestInit) =>
      Response.json({ totalTokens: 42 }),
    )
    initProviderRegistry({ studio: config })
    globalThis.fetch = fetch as unknown as typeof globalThis.fetch
    try {
      const messages = [{ role: 'user' as const, content: 'hello' }]
      const result = await geminiAdapter.countTokens(
        messages,
        [{ name: 'Read' }],
        `studio:${model.id}`,
        { system: 'instructions' },
      )
      expect(result).toEqual({ inputTokens: 42, outputTokens: 0 })
      const [url, init] = fetch.mock.calls[0]!
      expect(url).toBe(
        'http://localhost:9999/v1beta/models/gemini-4-neon-high:countTokens',
      )
      checkHeaders(init)
      const contents = [{ role: 'user', parts: [{ text: 'hello' }] }]
      const body = JSON.parse(init.body as string)
      expect(body).not.toHaveProperty('contents')
      expect(body.generateContentRequest).toMatchObject({
        model: `models/${model.id}`,
        contents,
        systemInstruction: { parts: [{ text: 'instructions' }] },
        tools: [{ functionDeclarations: [{ name: 'Read' }] }],
      })

      await geminiAdapter.countTokens(messages, [], `studio:${model.id}`, {
        endpoint: '/custom-count',
      })
      const [overrideUrl, overrideInit] = fetch.mock.calls[1]!
      expect(overrideUrl).toBe('http://localhost:9999/v1beta/custom-count')
      expect(JSON.parse(overrideInit.body as string)).toEqual({ contents })
    } finally {
      globalThis.fetch = original
      resetProviderRegistry()
    }
  })

  test('does not fall back to Google Cloud credentials or enable keys for Vertex', async () => {
    expect(deriveCapabilities(config)).toMatchObject({
      credentialRefresh: 'none',
      authManagedExternally: false,
      preservesReasoningAcrossTurns: true,
    })
    expect(deriveCapabilities(testConfig)).toMatchObject({
      credentialRefresh: 'gcp',
      authManagedExternally: true,
    })
    expect(
      await resolveGoogleAccessToken({ ...config, type: 'vertex' }),
    ).toBeNull()
    const fetch = mock(() => Response.json({}))
    await expect(
      geminiAdapter.createMessage(
        { ...provider, config: { ...config, auth: { active: 'apiKey' } } },
        makeRequest(),
        new AbortController().signal,
        fetch as unknown as typeof globalThis.fetch,
      ),
    ).rejects.toThrow('apiKey')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('gemini countTokens', () => {
  test('strips the provider prefix from the :countTokens model URL', async () => {
    const origFetch = globalThis.fetch
    let requestedUrl = ''
    initProviderRegistry({
      google: {
        type: 'gemini',
        baseUrl: 'http://localhost:9999/vertex-gemini/v1',
        auth: {
          active: 'bearer',
          bearer: { token: 'test-bearer' },
          gcp: { projectId: 'test-project', region: 'global' },
        },
        models: [{ id: 'gemini-4-neon' }],
      } as unknown as ProviderConfig,
    })
    globalThis.fetch = (async (url: string | URL) => {
      requestedUrl = String(url)
      return new Response(JSON.stringify({ totalTokens: 42 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof globalThis.fetch

    try {
      const result = await geminiAdapter.countTokens(
        [{ role: 'user', content: 'hello' }],
        [],
        'google:gemini-4-neon',
      )
      expect(requestedUrl).toBe(
        'http://localhost:9999/vertex-gemini/v1/projects/test-project/locations/global/publishers/google/models/gemini-4-neon:countTokens',
      )
      expect(result).toEqual({ inputTokens: 42, outputTokens: 0 })
    } finally {
      globalThis.fetch = origFetch
      resetProviderRegistry()
    }
  })

  test('builds documented Vertex hostnames for global, multi-region, and regional endpoints when baseUrl is unset', async () => {
    const cases: Array<[string, string]> = [
      ['global', 'https://aiplatform.googleapis.com/v1'],
      ['us', 'https://aiplatform.us.rep.googleapis.com/v1'],
      ['eu', 'https://aiplatform.eu.rep.googleapis.com/v1'],
      ['us-central1', 'https://us-central1-aiplatform.googleapis.com/v1'],
    ]
    for (const [region, expectedBase] of cases) {
      let capturedUrl = ''
      let headers = new Headers()
      const fetchOverride = (async (url: string | URL, init: RequestInit) => {
        capturedUrl = String(url)
        headers = new Headers(init.headers)
        return sseResponse([{ candidates: [{ finishReason: 'STOP' }] }])
      }) as unknown as typeof globalThis.fetch
      const cfg = {
        type: 'gemini',
        models: [{ id: 'gemini-4-neon' }],
        auth: {
          active: 'bearer',
          bearer: { token: 'test-token' },
          gcp: { projectId: 'test-project', region },
        },
      } as unknown as ProviderConfig
      const streaming = await geminiAdapter.createStream(
        { providerName: 'google', config: cfg },
        makeRequest({ model: 'gemini-4-neon' }),
        new AbortController().signal,
        fetchOverride,
      )
      for await (const _ of streaming.stream) {
        // drain
      }
      expect(headers.get('authorization')).toBe('Bearer test-token')
      expect(headers.has('x-goog-api-key')).toBe(false)
      expect(capturedUrl).toBe(
        `${expectedBase}/projects/test-project/locations/${region}/publishers/google/models/gemini-4-neon:streamGenerateContent?alt=sse`,
      )
    }
  })
})
