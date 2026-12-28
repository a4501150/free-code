/**
 * Per-model additionalHeaders: model-level custom HTTP headers are sent on
 * every outbound request (used by proxy-backed providers for routing).
 */
import { describe, test, expect } from 'bun:test'
import { openaiChatCompletionsAdapter } from '../../src/services/api/adapters/openai-chat-completions-adapter-impl.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import type { DomainMessageRequest } from '../../src/services/api/domain-transport.js'
import type { ResolvedProviderTarget } from '../../src/services/api/adapter.js'

const config: ProviderConfig = {
  type: 'openai-chat-completions',
  baseUrl: 'http://localhost:9999/v1',
  models: [
    {
      id: 'claude-opus-5-5',
      additionalHeaders: { 'X-LLM-Provider': 'claude' },
    },
  ],
  auth: { active: 'apiKey', apiKey: { key: 'test-key' } },
}

const provider: ResolvedProviderTarget = {
  providerName: 'spotify',
  config,
  model: config.models[0],
}

const request: DomainMessageRequest = {
  model: 'claude-opus-5-5',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  maxTokens: 64,
}

function captureFetch(responseBody: string, contentType: string) {
  let captured: Headers | undefined
  const fetchOverride = (async (_url: string, init: RequestInit) => {
    captured = new Headers(init?.headers)
    return new Response(responseBody, {
      status: 200,
      headers: { 'Content-Type': contentType },
    })
  }) as unknown as typeof globalThis.fetch
  return { fetchOverride, headers: () => captured }
}

describe('per-model additionalHeaders', () => {
  test('sends them on streaming requests', async () => {
    const { fetchOverride, headers } = captureFetch(
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      'text/event-stream',
    )

    const streaming = await openaiChatCompletionsAdapter.createStream(
      provider,
      request,
      new AbortController().signal,
      fetchOverride,
    )
    for await (const _ of streaming.stream) {
      // drain
    }
    streaming.release()
    expect(headers()?.get('x-llm-provider')).toBe('claude')
    expect(headers()?.get('session-id')).toBeTruthy()
  })

  test('sends them on non-streaming requests', async () => {
    const { fetchOverride, headers } = captureFetch(
      JSON.stringify({
        choices: [
          {
            message: { role: 'assistant', content: 'ok' },
            finish_reason: 'stop',
          },
        ],
      }),
      'application/json',
    )

    const response = await openaiChatCompletionsAdapter.createMessage(
      provider,
      request,
      new AbortController().signal,
      fetchOverride,
    )
    expect(response.message.content[0]).toMatchObject({
      type: 'text',
      text: 'ok',
    })
    expect(headers()?.get('x-llm-provider')).toBe('claude')
    expect(headers()?.get('session-id')).toBeTruthy()
  })

  test('does not let model headers override protocol or auth headers', async () => {
    const { fetchOverride, headers } = captureFetch(
      JSON.stringify({
        choices: [
          {
            message: { role: 'assistant', content: 'ok' },
            finish_reason: 'stop',
          },
        ],
      }),
      'application/json',
    )
    const conflictingProvider: ResolvedProviderTarget = {
      ...provider,
      model: {
        ...config.models[0],
        additionalHeaders: {
          'X-LLM-Provider': 'claude',
          Authorization: 'Bearer model-override',
          'Content-Type': 'text/plain',
        },
      },
    }

    await openaiChatCompletionsAdapter.createMessage(
      conflictingProvider,
      request,
      new AbortController().signal,
      fetchOverride,
    )
    expect(headers()?.get('x-llm-provider')).toBe('claude')
    expect(headers()?.get('authorization')).toBe('Bearer test-key')
    expect(headers()?.get('content-type')).toBe('application/json')
  })
})
