/**
 * Unit tests: Antigravity adapter domain transport.
 *
 * Tests createStream() and createMessage() which produce DomainStreamEvents
 * directly from cloudcode-pa SSE/JSON responses — response unwrapping,
 * multi-line data events, continuation legs, and tool-call round trips.
 */
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import {
  antigravityAdapter,
  clearAntigravityProjectCache,
} from '../../src/services/api/adapters/antigravity-adapter-impl.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import type { DomainMessageRequest } from '../../src/services/api/domain-transport.js'
import type { DomainStreamEvent } from '../../src/types/domain.js'
import { DomainTransportError } from '../../src/services/api/domain-errors.js'

const PROXY_BASE = 'http://localhost:9999/antigravity'

const testConfig: ProviderConfig = {
  type: 'antigravity',
  baseUrl: PROXY_BASE,
  models: [{ id: 'gemini-3-flash' }],
  auth: { active: 'bearer', bearer: { token: 'proxy-secret' } },
}

function makeRequest(
  overrides?: Partial<DomainMessageRequest>,
): DomainMessageRequest {
  return {
    model: 'gemini-3-flash',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    maxTokens: 1024,
    ...overrides,
  }
}

/** Frame with the cloudcode-pa envelope wrapping the Gemini response. */
function frame(inner: Record<string, unknown>): string {
  return JSON.stringify({ response: inner })
}

const DISCOVERY_BODY = {
  cloudaicompanionProject: { id: 'proj-transport' },
}

function sse(frames: string[]): Response {
  return new Response(frames.map(f => `data: ${f}\n\n`).join(''), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function collectEvents(
  stream: AsyncIterable<DomainStreamEvent>,
): Promise<DomainStreamEvent[]> {
  const events: DomainStreamEvent[] = []
  for await (const event of stream) {
    events.push(event)
  }
  return events
}

beforeEach(() => {
  clearAntigravityProjectCache()
})

afterEach(() => {
  clearAntigravityProjectCache()
})

describe('Antigravity adapter: createStream', () => {
  test('emits the domain lifecycle for a text response with envelope unwrapping', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      // One JSON payload split across two data: lines of a single event
      const full = frame({
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'lo!' }] },
          },
        ],
      })
      const body = [
        `data: ${frame({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'Hel' }] },
            },
          ],
        })}\n\n`,
        `data: ${full.slice(0, 40)}\ndata: ${full.slice(40)}\n\n`,
        `data: ${frame({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: '' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
        })}\n\n`,
      ].join('')
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }) as typeof globalThis.fetch

    const result = await antigravityAdapter.createStream(
      { providerName: 'transport-text', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    const events = await collectEvents(result.stream)
    expect(events[0].type).toBe('message_start')
    expect(events[1].type).toBe('content_block_start')
    expect(events[2].type).toBe('content_block_delta')
    expect(events[2].delta).toEqual({ type: 'text_delta', text: 'Hel' })
    expect(events[3].type).toBe('content_block_delta')
    expect(events[3].delta).toEqual({ type: 'text_delta', text: 'lo!' })
    expect(events[4].type).toBe('content_block_stop')
    const delta = events.find(e => e.type === 'message_delta') as {
      delta: { stop_reason: string }
      usage: { input_tokens: number; output_tokens: number }
    }
    expect(delta.delta.stop_reason).toBe('end_turn')
    expect(delta.usage).toEqual({
      input_tokens: 10,
      output_tokens: 4,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: null,
    })
    expect(events[events.length - 1].type).toBe('message_stop')
  })

  test('follows continuation legs and drops contents from the continuation request', async () => {
    const bodies: Array<Record<string, unknown>> = []
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      if (url.includes('fetchAvailableModels')) {
        return new Response(JSON.stringify({ models: {} }), { status: 200 })
      }
      bodies.push(body)
      if (bodies.length === 1) {
        // Leg 1: cut off by the server-side token budget
        return sse([
          frame({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'part1-' }] },
                finishReason: 'CONTINUATION',
                continuationToken: 'cont-tok-1',
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 6 },
          }),
        ])
      }
      // Leg 2: the continuation completes
      return sse([
        frame({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'part2' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 11 },
        }),
      ])
    }) as typeof globalThis.fetch

    const result = await antigravityAdapter.createStream(
      { providerName: 'transport-continuation', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    const events = await collectEvents(result.stream)
    const textDeltas = events
      .filter(e => e.type === 'content_block_delta')
      .map(e => (e.delta as { text?: string }).text)
    expect(textDeltas).toEqual(['part1-', 'part2'])

    // Usage accumulated across legs
    const delta = events.find(e => e.type === 'message_delta') as {
      usage: { output_tokens: number }
    }
    expect(delta.usage.output_tokens).toBe(11)

    // Two chat POSTs: the continuation request keeps only the bookkeeping
    expect(bodies).toHaveLength(2)
    const continuationRequest = bodies[1]!.request as Record<string, unknown>
    expect(continuationRequest.continuationToken).toBe('cont-tok-1')
    expect(continuationRequest.contents).toBeUndefined()
    expect(continuationRequest.tools).toBeUndefined()
    expect(continuationRequest.systemInstruction).toBeUndefined()
    expect(continuationRequest.generationConfig).toBeUndefined()
    expect(continuationRequest.safetySettings).toBeUndefined()
    expect(continuationRequest.sessionId).toBeDefined()
    expect(continuationRequest.labels).toBeDefined()
    expect(String(bodies[1]!.requestId)).toMatch(/\/2$/)
    expect(bodies[1]!.project).toBe('proj-transport')
    expect(bodies[1]!.model).toBe('gemini-3-flash')
  })

  test('emits tool_use blocks with providerState signatures', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      return sse([
        frame({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: { name: 'bash', args: { command: 'ls' } },
                    thoughtSignature: 'sig-1',
                  },
                ],
                finishReason: 'STOP',
              },
            },
          ],
        }),
      ])
    }) as typeof globalThis.fetch

    const result = await antigravityAdapter.createStream(
      { providerName: 'transport-tool', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    const events = await collectEvents(result.stream)
    const start = events.find(e => e.type === 'content_block_start') as {
      content_block: { type: string; name: string; id: string }
    }
    expect(start.content_block.type).toBe('tool_use')
    expect(start.content_block.name).toBe('bash')
    const jsonDelta = events.find(e => e.type === 'content_block_delta') as {
      delta: { type: string; partial_json: string }
    }
    expect(jsonDelta.delta.type).toBe('input_json_delta')
    expect(JSON.parse(jsonDelta.delta.partial_json)).toEqual({ command: 'ls' })
    const stop = events.find(e => e.type === 'content_block_stop') as {
      providerState?: { antigravity?: { thoughtSignature?: string } }
    }
    expect(stop.providerState?.antigravity?.thoughtSignature).toBe('sig-1')
    const delta = events.find(e => e.type === 'message_delta') as {
      delta: { stop_reason: string }
    }
    expect(delta.delta.stop_reason).toBe('tool_use')
  })

  test('throws DomainTransportError when the leg POST fails', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: 'bad envelope',
          },
        }),
        { status: 400 },
      )
    }) as typeof globalThis.fetch

    const result = await antigravityAdapter.createStream(
      { providerName: 'transport-error', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    let threw: unknown
    try {
      await collectEvents(result.stream)
    } catch (err) {
      threw = err
    }
    expect(threw).toBeInstanceOf(DomainTransportError)
    expect((threw as DomainTransportError).status).toBe(400)
  })
})

describe('Antigravity adapter: createMessage', () => {
  test('returns the unwrapped non-streaming response with usage', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      expect(url).toBe(`${PROXY_BASE}/v1internal:generateContent`)
      return new Response(
        JSON.stringify({
          response: {
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ text: 'answer' }],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: {
              promptTokenCount: 7,
              candidatesTokenCount: 3,
              cachedContentTokenCount: 2,
            },
          },
        }),
        { status: 200 },
      )
    }) as typeof globalThis.fetch

    const { message } = await antigravityAdapter.createMessage(
      { providerName: 'message-happy', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    expect(message.content).toHaveLength(1)
    expect(message.content[0]).toEqual({ type: 'text', text: 'answer' })
    expect(message.stop_reason).toBe('end_turn')
    expect(message.usage).toEqual({
      input_tokens: 5,
      output_tokens: 3,
      cache_read_input_tokens: 2,
      cache_creation_input_tokens: null,
    })
  })

  test('round-trips a tool call with its thought signature', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          response: {
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: { name: 'read', args: { path: '/a' } },
                      thoughtSignature: 'sig-2',
                    },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 },
          },
        }),
        { status: 200 },
      )
    }) as typeof globalThis.fetch

    const { message } = await antigravityAdapter.createMessage(
      { providerName: 'message-tool', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    expect(message.content[0]).toEqual({
      type: 'tool_use',
      id: expect.any(String),
      name: 'read',
      input: { path: '/a' },
      providerState: { antigravity: { thoughtSignature: 'sig-2' } },
    })
    expect(message.stop_reason).toBe('tool_use')
  })

  test('follows continuation legs in non-streaming mode', async () => {
    const bodies: Array<Record<string, unknown>> = []
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
      }
      if (url.includes('fetchAvailableModels')) {
        return new Response(JSON.stringify({ models: {} }), { status: 200 })
      }
      bodies.push(body)
      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({
            response: {
              candidates: [
                {
                  content: { role: 'model', parts: [{ text: 'one-' }] },
                  finishReason: 'CONTINUATION',
                  continuationToken: 'tok-n-1',
                },
              ],
              usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
            },
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          response: {
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'two' }] },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 4 },
          },
        }),
        { status: 200 },
      )
    }) as typeof globalThis.fetch

    const { message } = await antigravityAdapter.createMessage(
      { providerName: 'message-continuation', config: testConfig },
      makeRequest(),
      new AbortController().signal,
    )

    const texts = message.content.map(c => (c as { text?: string }).text)
    expect(texts).toEqual(['one-', 'two'])
    expect(message.usage.output_tokens).toBe(4)
    expect(bodies).toHaveLength(2)
    expect(
      (bodies[1]!.request as Record<string, unknown>).continuationToken,
    ).toBe('tok-n-1')
    expect(
      (bodies[1]!.request as Record<string, unknown>).contents,
    ).toBeUndefined()
  })
})
