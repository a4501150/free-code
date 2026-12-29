import { describe, expect, test } from 'bun:test'
import { codexAdapter } from '../../src/services/api/adapters/codex-adapter-impl.js'
import type { DomainMessageRequest } from '../../src/services/api/domain-transport.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'

const testConfig: ProviderConfig = {
  type: 'openai-responses',
  baseUrl: 'http://localhost:9999',
  models: [{ id: 'gpt-test' }],
  auth: { active: 'bearer', bearer: { token: 'test-token' } },
}

function makeRequest(
  overrides: Partial<DomainMessageRequest> = {},
): DomainMessageRequest {
  return {
    model: 'gpt-test',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    maxTokens: 1024,
    ...overrides,
  }
}

function completedSse(): Response {
  return new Response(
    `event: response.completed\ndata: ${JSON.stringify({
      type: 'response.completed',
      response: { usage: { input_tokens: 10, output_tokens: 5 } },
    })}\n\n`,
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  )
}

type Captured = {
  body: Record<string, unknown>
  headers: Record<string, string>
}

async function capture(
  config: ProviderConfig,
  request: DomainMessageRequest,
): Promise<Captured> {
  let captured: Captured = { body: {}, headers: {} }
  const fetchOverride = (async (_url: string, init: RequestInit) => {
    captured = {
      body: JSON.parse(init.body as string),
      headers: init.headers as Record<string, string>,
    }
    return completedSse()
  }) as unknown as typeof globalThis.fetch
  const response = await codexAdapter.createStream(
    { providerName: 'test', config },
    request,
    new AbortController().signal,
    fetchOverride,
  )
  for await (const _ of response.stream) {
    // drain
  }
  return captured
}

describe('Codex Responses request shape', () => {
  test('rides the system prompt as the first input item, never as instructions', async () => {
    const { body } = await capture(
      testConfig,
      makeRequest({
        system: [{ type: 'text', text: 'You are a coding agent.' }],
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
        ],
      }),
    )

    expect(body.instructions).toBeUndefined()
    const input = body.input as Array<Record<string, unknown>>
    expect(input[0]).toEqual({
      type: 'message',
      role: 'developer',
      content: [{ type: 'input_text', text: 'You are a coding agent.' }],
    })
    // Single-text user content collapses to the string form the adapter ships.
    expect(input[1]).toEqual({
      role: 'user',
      content: 'Hello',
    })
  })

  test('sends dash-spelled session and thread headers only', async () => {
    const { headers } = await capture(testConfig, makeRequest())

    expect(headers['session-id']).toBeTruthy()
    expect(headers['thread-id']).toEqual(headers['session-id'])
    expect(headers['x-client-request-id']).toEqual(headers['session-id'])
    expect(headers.session_id).toBeUndefined()
  })

  test('cacheKey drives the session headers and prompt_cache_key', async () => {
    const { headers, body } = await capture(
      testConfig,
      makeRequest({
        cacheKey: 'fork-parent-cache',
        conversationId: 'fork-conversation',
      }),
    )

    expect(headers['session-id']).toBe('fork-parent-cache')
    expect(headers['thread-id']).toBe('fork-parent-cache')
    expect(headers['x-client-request-id']).toBe('fork-parent-cache')
    expect(body.prompt_cache_key).toBe('fork-parent-cache')
  })

  test('sends stream_options only with a summary on the direct OpenAI backend', async () => {
    const proxied = await capture(
      testConfig,
      makeRequest({
        outputConfig: { effort: 'high', reasoningSummary: 'auto' },
      }),
    )
    expect(proxied.body.stream_options).toBeUndefined()

    const direct = await capture(
      { ...testConfig, baseUrl: undefined },
      makeRequest({
        outputConfig: { effort: 'high', reasoningSummary: 'auto' },
      }),
    )
    expect(direct.body.stream_options).toEqual({
      reasoning_summary_delivery: 'sequential_cutoff',
    })

    const noSummary = await capture(
      { ...testConfig, baseUrl: undefined },
      makeRequest({ outputConfig: { effort: 'high' } }),
    )
    expect(noSummary.body.stream_options).toBeUndefined()
  })
})
