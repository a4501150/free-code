/**
 * Fast mode is a per-model capability (Anthropic lists it under model
 * capabilities, "works only on supported models"): a model entry must
 * declare `supportsFastMode` itself — the provider wire type grants
 * nothing, not even `anthropic`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import {
  isFastModeSupportedByModel,
  isFastModeUserEnabledForModel,
} from '../../src/utils/fastMode.js'
import {
  initProviderRegistry,
  resetProviderRegistry,
} from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'

afterEach(() => {
  resetProviderRegistry()
})

const AUTH: ProviderConfig['auth'] = {
  active: 'apiKey',
  apiKey: { key: 'k' },
}

function loadProviders(providers: Record<string, ProviderConfig>) {
  resetProviderRegistry()
  initProviderRegistry(providers)
}

describe('fast mode per-model capability', () => {
  test('model declaring supportsFastMode is supported on any provider type', () => {
    loadProviders({
      'my-openai': {
        type: 'openai-chat-completions',
        baseUrl: 'http://127.0.0.1:1',
        auth: AUTH,
        models: [{ id: 'fast-model', supportsFastMode: true }],
      },
    })
    expect(isFastModeSupportedByModel('my-openai:fast-model')).toBe(true)
  })

  test('anthropic provider type no longer implies fast mode', () => {
    loadProviders({
      a: {
        type: 'anthropic',
        baseUrl: 'http://127.0.0.1:1',
        auth: AUTH,
        models: [{ id: 'plain-model' }],
      },
    })
    expect(isFastModeSupportedByModel('a:plain-model')).toBe(false)
  })

  test('undeclared and unknown models fail closed', () => {
    loadProviders({
      a: {
        type: 'anthropic',
        baseUrl: 'http://127.0.0.1:1',
        auth: AUTH,
        models: [{ id: 'plain-model', supportsFastMode: false }],
      },
    })
    expect(isFastModeSupportedByModel('a:plain-model')).toBe(false)
    expect(isFastModeSupportedByModel('a:missing-model')).toBe(false)
  })

  test('the per-model fastModeEnabled user toggle is the only on-switch', () => {
    loadProviders({
      a: {
        type: 'anthropic',
        baseUrl: 'http://127.0.0.1:1',
        auth: AUTH,
        models: [
          { id: 'opted-in', supportsFastMode: true, fastModeEnabled: true },
          { id: 'capable-off', supportsFastMode: true },
          { id: 'toggle-without-capability', fastModeEnabled: true },
        ],
      },
    })
    expect(isFastModeUserEnabledForModel('a:opted-in')).toBe(true)
    expect(isFastModeUserEnabledForModel('a:capable-off')).toBe(false)
    // The user flag alone never enables fast mode — the capability must
    // co-occur for getInitialFastModeSetting to report on.
    expect(isFastModeSupportedByModel('a:toggle-without-capability')).toBe(
      false,
    )
  })
})
