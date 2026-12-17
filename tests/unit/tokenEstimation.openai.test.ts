/**
 * Unit tests for provider token counting:
 * - OpenAI-family adapters call `/responses/input_tokens` instead of local BPE.
 * - Endpoint absence is negative-cached and falls back to the universal
 *   estimator; transient failures use a cooldown.
 * - Online calibration learns a multiplier from real response usage.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type {
  TokenCountMessageParam,
  TokenCountToolParam,
} from '../../src/services/api/adapter.js'
import { openaiChatCompletionsAdapter } from '../../src/services/api/adapters/openai-chat-completions-adapter-impl.js'
import {
  countMessagesTokensWithAPI,
  estimateRequestTokens,
  getTokenCalibrationMultiplier,
  recordRequestTokenCalibration,
  resetTokenCalibration,
  resetTokenCountEndpointState,
  estimateDomainRequestTokensRaw,
} from '../../src/services/tokenEstimation.js'
import {
  initProviderRegistry,
  resetProviderRegistry,
} from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'

const origFetch = globalThis.fetch
const origNodeEnv = process.env.NODE_ENV

function installProvider(overrides?: Partial<ProviderConfig>) {
  initProviderRegistry({
    local: {
      type: 'openai-chat-completions',
      baseUrl: 'http://example.test/v1',
      models: [{ id: 'test-model' }],
      auth: { active: 'apiKey', apiKey: { key: 'test-key' } },
      ...overrides,
    } as ProviderConfig,
  })
}

afterEach(() => {
  process.env.NODE_ENV = origNodeEnv
  globalThis.fetch = origFetch
  resetProviderRegistry()
  resetTokenCalibration()
  resetTokenCountEndpointState()
})

beforeEach(() => {
  process.env.NODE_ENV = 'development'
  resetTokenCalibration()
  resetTokenCountEndpointState()
})

describe('openai-chat-completions adapter countTokens', () => {
  test('posts Responses input_tokens body to /responses/input_tokens', async () => {
    installProvider()
    let requestedUrl = ''
    let requestedBody: Record<string, unknown> | undefined
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      requestedUrl = String(url)
      requestedBody = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ input_tokens: 42 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof globalThis.fetch

    const messages: TokenCountMessageParam[] = [
      { role: 'user', content: 'Hello world' },
    ]
    const tools: TokenCountToolParam[] = [
      {
        name: 'Bash',
        description: 'Run a command',
        input_schema: {
          type: 'object',
          properties: { command: { type: 'string' } },
        },
      },
    ]
    const result = await openaiChatCompletionsAdapter.countTokens(
      messages,
      tools,
      'local:test-model',
      { system: 'You are helpful.' },
    )
    expect(result).toEqual({ inputTokens: 42, outputTokens: 0 })
    expect(requestedUrl).toBe('http://example.test/v1/responses/input_tokens')
    expect(requestedBody?.model).toBe('test-model')
    expect(requestedBody?.instructions).toBe('You are helpful.')
    expect(Array.isArray(requestedBody?.input)).toBe(true)
    expect(Array.isArray(requestedBody?.tools)).toBe(true)
  })

  test('returns null on an unsupported endpoint status', async () => {
    installProvider()
    globalThis.fetch = (async () =>
      new Response('not found', {
        status: 404,
      })) as unknown as typeof globalThis.fetch
    const result = await openaiChatCompletionsAdapter.countTokens(
      [{ role: 'user', content: 'hi' }],
      [],
      'local:test-model',
    )
    expect(result).toBeNull()
  })

  test('throws on transient endpoint failure', async () => {
    installProvider()
    globalThis.fetch = (async () =>
      new Response('boom', {
        status: 500,
      })) as unknown as typeof globalThis.fetch
    await expect(
      openaiChatCompletionsAdapter.countTokens(
        [{ role: 'user', content: 'hi' }],
        [],
        'local:test-model',
      ),
    ).rejects.toThrow(/token-count endpoint failed/)
  })
})

describe('countMessagesTokensWithAPI fallback and negative cache', () => {
  test('uses the endpoint when it works', async () => {
    installProvider()
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ input_tokens: 123 }), {
        status: 200,
      })) as unknown as typeof globalThis.fetch
    const count = await countMessagesTokensWithAPI(
      [{ role: 'user', content: 'hello' }],
      [],
      { model: 'local:test-model' },
    )
    expect(count).toBe(123)
  })

  test('negative-caches a 404 and falls back to the calibrated estimator', async () => {
    installProvider()
    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      return new Response('not found', { status: 404 })
    }) as unknown as typeof globalThis.fetch

    const messages: TokenCountMessageParam[] = [
      { role: 'user', content: 'hello world' },
    ]
    const first = await countMessagesTokensWithAPI(messages, [], {
      model: 'local:test-model',
    })
    const second = await countMessagesTokensWithAPI(messages, [], {
      model: 'local:test-model',
    })
    expect(calls).toBe(1)
    expect(first).toBeGreaterThan(0)
    expect(second).toBe(first)
  })
})

describe('universal estimator and online calibration', () => {
  test('counts non-ASCII text more heavily than ASCII', () => {
    const ascii = estimateRequestTokens(
      { messages: [{ role: 'user', content: 'a'.repeat(100) }] },
      { calibrate: false },
    )
    const cjk = estimateRequestTokens(
      { messages: [{ role: 'user', content: '你'.repeat(100) }] },
      { calibrate: false },
    )
    expect(cjk).toBeGreaterThan(ascii * 2)
  })

  test('learns a multiplier from real usage after first request', () => {
    installProvider()
    const raw = estimateDomainRequestTokensRaw({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
    })
    expect(raw).toBeGreaterThan(0)
    recordRequestTokenCalibration({
      model: 'local:test-model',
      rawEstimatedTokens: raw,
      usage: { input_tokens: raw * 2, output_tokens: 10 },
    })
    expect(getTokenCalibrationMultiplier('local:test-model')).toBeCloseTo(2, 5)
    const calibrated = estimateRequestTokens(
      { messages: [{ role: 'user', content: 'hello' }] },
      { model: 'local:test-model' },
    )
    expect(calibrated).toBeGreaterThan(0)
  })
})
