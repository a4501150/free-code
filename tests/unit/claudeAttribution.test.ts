import { afterEach, describe, expect, test } from 'bun:test'
import {
  getProviderRegistry,
  initProviderRegistry,
  resetProviderRegistry,
} from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'

afterEach(() => {
  resetProviderRegistry()
})

function attributionEnabled(provider: Partial<ProviderConfig>): boolean {
  resetProviderRegistry()
  const config = {
    type: 'anthropic',
    auth: { active: 'apiKey', apiKey: { key: 'k' } },
    models: [{ id: 'test-model' }],
    ...provider,
  } as ProviderConfig
  initProviderRegistry({ p: config })
  return getProviderRegistry().isClaudeAttributionEnabled('p:test-model')
}

describe('claudeAttribution capability', () => {
  test('is off by default for API-key Anthropic providers', () => {
    expect(attributionEnabled({})).toBe(false)
    expect(attributionEnabled({ baseUrl: 'https://api.anthropic.com' })).toBe(
      false,
    )
  })

  test('is on by default for Anthropic OAuth providers', () => {
    expect(
      attributionEnabled({
        auth: { active: 'oauth' } as ProviderConfig['auth'],
      }),
    ).toBe(true)
  })

  test('is off for Anthropic-wire proxies unless they opt in', () => {
    expect(attributionEnabled({ baseUrl: 'http://localhost:3030' })).toBe(false)
    expect(
      attributionEnabled({
        baseUrl: 'http://localhost:3030',
        capabilities: { claudeAttribution: true },
      }),
    ).toBe(true)
    expect(
      attributionEnabled({
        baseUrl: 'http://localhost:3030',
        auth: { active: 'oauth' } as ProviderConfig['auth'],
      }),
    ).toBe(true)
  })

  test('explicit capability config overrides the OAuth default', () => {
    expect(
      attributionEnabled({
        auth: { active: 'oauth' } as ProviderConfig['auth'],
        capabilities: { claudeAttribution: false },
      }),
    ).toBe(false)
  })

  test('never applies to non-Anthropic provider types', () => {
    expect(
      attributionEnabled({
        type: 'openai-responses',
        capabilities: { claudeAttribution: true },
      }),
    ).toBe(false)
  })
})
