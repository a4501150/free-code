import { describe, test, expect } from 'bun:test'
import { anthropicAdapter } from '../../src/services/api/adapters/anthropic-adapter-impl.js'
import { getSessionId } from '../../src/bootstrap/state.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import type { DomainMessageRequest } from '../../src/services/api/domain-transport.js'
import type { ResolvedProviderTarget } from '../../src/services/api/adapter.js'

const messageResponse = {
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text: 'ok' }],
  model: 'claude-opus-5-5',
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
}

const request: DomainMessageRequest = {
  model: 'claude-opus-5-5',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  maxTokens: 16,
}

function makeProvider(
  auth: ProviderConfig['auth'],
  capabilities?: ProviderConfig['capabilities'],
): ResolvedProviderTarget {
  const config: ProviderConfig = {
    type: 'anthropic',
    baseUrl: 'http://localhost:9999/claude',
    models: [{ id: 'claude-opus-5-5' }],
    auth,
    ...(capabilities ? { capabilities } : {}),
  }
  return { providerName: 'test', config, model: config.models[0] }
}

async function captureHeaders(
  provider: ResolvedProviderTarget,
  requestOverrides: Partial<DomainMessageRequest> = {},
): Promise<Headers> {
  let captured: Headers | undefined
  const fetchOverride = (async (_url: string, init: RequestInit) => {
    captured = new Headers(init?.headers)
    return new Response(JSON.stringify(messageResponse), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof globalThis.fetch

  await anthropicAdapter.createMessage(
    provider,
    { ...request, ...requestOverrides },
    new AbortController().signal,
    fetchOverride,
  )
  return captured!
}

describe('Anthropic adapter identity gating', () => {
  test('bearer/proxy providers send neutral session-id but no Claude Code identity', async () => {
    const headers = await captureHeaders(
      makeProvider({ active: 'bearer', bearer: { token: 'proxy-secret' } }),
    )
    expect(headers.get('x-app')).toBeNull()
    expect(headers.get('x-claude-code-session-id')).toBeNull()
    expect(headers.get('session-id')).toBe(getSessionId())
    expect(headers.get('user-agent') ?? '').not.toMatch(/^claude-cli\//)
  })

  test('attribution-enabled providers send the full Claude Code header set', async () => {
    const headers = await captureHeaders(
      makeProvider(
        { active: 'bearer', bearer: { token: 'proxy-secret' } },
        { claudeAttribution: true },
      ),
    )
    expect(headers.get('x-app')).toBe('cli')
    expect(headers.get('x-claude-code-session-id')).toBe(getSessionId())
    expect(headers.get('user-agent')).toMatch(/^claude-cli\//)
    expect(headers.get('session-id')).toBeNull()
  })

  test('cacheKey drives the affinity header while conversationId stays metadata', async () => {
    const proxy = await captureHeaders(
      makeProvider({ active: 'bearer', bearer: { token: 'proxy-secret' } }),
      { cacheKey: 'fork-parent-cache', conversationId: 'fork-conversation' },
    )
    expect(proxy.get('session-id')).toBe('fork-parent-cache')

    const attributed = await captureHeaders(
      makeProvider(
        { active: 'bearer', bearer: { token: 'proxy-secret' } },
        { claudeAttribution: true },
      ),
      { cacheKey: 'fork-parent-cache', conversationId: 'fork-conversation' },
    )
    expect(attributed.get('x-claude-code-session-id')).toBe('fork-parent-cache')
  })
})
