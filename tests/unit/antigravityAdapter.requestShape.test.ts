/**
 * Unit tests: Antigravity adapter request shape.
 *
 * Verifies the v1internal envelope construction, content normalization
 * (turn boundaries, functionResponse shapes, safetySettings defaults), and
 * the thought-signature sentinel policy for synthetic history.
 */
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import {
  antigravityAdapter,
  clearAntigravityProjectCache,
} from '../../src/services/api/adapters/antigravity-adapter-impl.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import type { DomainMessageRequest } from '../../src/services/api/domain-transport.js'

const PROXY_BASE = 'http://localhost:9999/antigravity'

function proxiedConfig(): ProviderConfig {
  return {
    type: 'antigravity',
    baseUrl: PROXY_BASE,
    models: [{ id: 'gemini-3-flash' }],
    auth: { active: 'bearer', bearer: { token: 'proxy-secret' } },
  }
}

function directConfig(): ProviderConfig {
  return {
    type: 'antigravity',
    models: [{ id: 'gemini-3-flash' }],
    auth: { active: 'oauth', oauth: { accessToken: 'direct-token' } },
  }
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

function stopFrame(text = 'x'): string {
  return frame({
    candidates: [
      {
        content: { role: 'model', parts: [{ text }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
  })
}

const DISCOVERY_BODY = {
  cloudaicompanionProject: { id: 'proj-abc' },
  currentTier: { id: 'tier-individual' },
}

interface CapturedRequest {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

async function captureStreamRequests(
  config: ProviderConfig,
  request: DomainMessageRequest,
  opts?: {
    providerName?: string
    respondWith?: (url: string, body: Record<string, unknown>) => Response
  },
): Promise<CapturedRequest[]> {
  const captured: CapturedRequest[] = []
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    captured.push({
      url,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body,
    })
    if (url.includes('loadCodeAssist')) {
      return new Response(JSON.stringify(DISCOVERY_BODY), { status: 200 })
    }
    return (
      opts?.respondWith?.(url, body) ??
      new Response(`data: ${stopFrame()}\n\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    )
  }) as typeof globalThis.fetch

  const result = await antigravityAdapter.createStream(
    { providerName: opts?.providerName ?? 'test-slot', config },
    request,
    new AbortController().signal,
    fetchImpl,
  )
  for await (const _event of result.stream) {
    // drain
  }
  return captured
}

beforeEach(() => {
  clearAntigravityProjectCache()
})

afterEach(() => {
  clearAntigravityProjectCache()
})

describe('Antigravity adapter: request shape', () => {
  test('builds the v1internal envelope with project/requestId/sessionId/labels', async () => {
    const captured = await captureStreamRequests(proxiedConfig(), makeRequest())

    expect(captured.length).toBe(2)
    const discovery = captured[0]!
    expect(discovery.url).toBe(`${PROXY_BASE}/daily/v1internal:loadCodeAssist`)

    const chat = captured[1]!
    expect(chat.url).toBe(`${PROXY_BASE}/v1internal:streamGenerateContent?alt=sse`)
    expect(chat.headers['content-type']).toBe('application/json')
    // Proxied mode: no Antigravity UA (the proxy injects it)
    expect(chat.headers['user-agent']).toBeUndefined()

    expect(chat.body.project).toBe('proj-abc')
    expect(String(chat.body.requestId)).toMatch(
      /^agent\/[0-9a-f-]{36}\/\d+\/[0-9a-f-]{36}\/1$/,
    )
    expect(chat.body.model).toBe('gemini-3-flash')
    expect(chat.body.userAgent).toBe('antigravity')
    expect(chat.body.requestType).toBe('agent')

    const request = chat.body.request as Record<string, unknown>
    // sessionId is an FNV-1a 64-bit hash formatted as a signed int64 decimal
    expect(String(request.sessionId)).toMatch(/^-?\d+$/)
    const labels = request.labels as Record<string, string>
    expect(labels.cascade_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(labels.root_cascade_id).toBe(labels.cascade_id)
    expect(labels.trajectory_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(labels.prompt_id).toMatch(/^[0-9a-f-]{36}$/)

    const contents = request.contents as Array<{ role: string }>
    expect(contents).toEqual([{ role: 'user', parts: [{ text: 'Hello' }] }])
  })

  test('direct mode sends the Antigravity user-agent and hits cloudcode-pa hosts', async () => {
    const captured = await captureStreamRequests(directConfig(), makeRequest())

    expect(captured[0]!.url).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
    )
    expect(captured[1]!.url).toBe(
      'https://cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse',
    )
    expect(captured[1]!.headers['user-agent']).toMatch(/^antigravity\/hub\//)
  })

  test('applies safetySettings defaults', async () => {
    const captured = await captureStreamRequests(proxiedConfig(), makeRequest())
    const safety = (captured[1]!.body.request as Record<string, unknown>)
      .safetySettings as Array<{ category: string; threshold: string }>
    expect(safety).toEqual([
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
    ])
  })

  test('enforces user-turn boundaries (leading model / trailing model)', async () => {
    const request = makeRequest({
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'earlier reply' }],
        },
        { role: 'user', content: [{ type: 'text', text: 'question' }] },
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'last model turn' }],
        },
      ],
    })
    const captured = await captureStreamRequests(proxiedConfig(), request)
    const contents = (captured[1]!.body.request as Record<string, unknown>)
      .contents as Array<{ role: string; parts: Array<{ text?: string }> }>
    expect(contents[0]!.role).toBe('user')
    expect(contents[0]!.parts[0]!.text).toBe('')
    expect(contents[contents.length - 1]!.role).toBe('user')
    expect(contents[contents.length - 1]!.parts[0]!.text).toBe('')
  })

  test('normalizes single-key result functionResponse to output', async () => {
    const request = makeRequest({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'run it' }] },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'bash', input: {} }],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              content: 'ok',
            },
          ],
        },
      ],
    })
    const captured = await captureStreamRequests(proxiedConfig(), request)
    const contents = (captured[1]!.body.request as Record<string, unknown>)
      .contents as Array<{
      role: string
      parts: Array<{
        functionResponse?: { name: string; response: Record<string, unknown> }
      }>
    }>
    const fnResp = contents
      .flatMap(c => c.parts)
      .find(p => p.functionResponse)?.functionResponse
    expect(fnResp).toBeDefined()
    expect(fnResp!.name).toBe('bash')
    expect(Object.keys(fnResp!.response)).toEqual(['output'])
    expect(fnResp!.response['output']).toBe('ok')
  })

  test('applies the signature sentinel to synthetic functionCalls and preserves real signatures', async () => {
    const request = makeRequest({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'go' }] },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'bash',
              input: {},
              providerState: {
                antigravity: { thoughtSignature: 'real-signature' },
              },
            },
            { type: 'tool_use', id: 't2', name: 'read', input: {} },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a' }],
        },
      ],
    })
    const captured = await captureStreamRequests(proxiedConfig(), request)
    const parts = (
      (captured[1]!.body.request as Record<string, unknown>)
        .contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    )
      .find(c => c.role === 'model')!
      .parts
    const fnCalls = parts.filter(p => p.functionCall)
    expect(fnCalls).toHaveLength(2)
    expect(fnCalls[0]!.thoughtSignature).toBe('real-signature')
    // First synthetic call gets the documented bypass sentinel
    expect(fnCalls[1]!.thoughtSignature).toBe('skip_thought_signature_validator')
  })

  test('reuses the cached project across requests for the same provider slot', async () => {
    const config = proxiedConfig()
    await captureStreamRequests(config, makeRequest(), { providerName: 'cache-slot' })
    const captured = await captureStreamRequests(config, makeRequest(), {
      providerName: 'cache-slot',
    })
    // Second request: only the chat POST — discovery was cached
    expect(captured).toHaveLength(1)
    expect(captured[0]!.body.project).toBe('proj-abc')
  })
})
