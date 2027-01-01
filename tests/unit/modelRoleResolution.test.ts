import { afterEach, describe, expect, test } from 'bun:test'
import { resolveAgentModel } from '../../src/utils/model/agent.js'
import {
  getMainLoopModel,
  getModel,
  getModelOrNull,
  getUtilityModel,
} from '../../src/utils/model/modelResolution.js'
import { resetProviderRegistry } from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

const providers: Record<string, ProviderConfig> = {
  anthropic: {
    type: 'anthropic',
    auth: { active: 'apiKey', apiKey: { key: 'k' } },
    models: [
      { id: 'main-model' },
      { id: 'utility-model' },
      { id: 'sub-model' },
      { id: 'advisor-model' },
    ],
  },
}

let cfg: TestConfig | undefined

function useSettings(settings: Record<string, unknown> = {}): void {
  cfg?.restore()
  resetProviderRegistry()
  cfg = setupTestConfig({ providers, ...settings })
}

afterEach(() => {
  resetProviderRegistry()
  cfg?.restore()
  cfg = undefined
})

describe('model role resolution', () => {
  test('model role fails fast when unset', () => {
    useSettings()
    expect(() => getModel('model')).toThrow(
      /set "model" in modelSettings\.json/,
    )
    expect(getModelOrNull('model')).toBeUndefined()
  })

  test('utility and subagent roles fail fast when model is also unset', () => {
    useSettings()
    expect(() => getUtilityModel()).toThrow(/fallback "model" is also unset/)
    expect(() => getModel('subagentModel')).toThrow(
      /fallback "model" is also unset/,
    )
  })

  test('model role parses and qualifies the configured value', () => {
    useSettings({ model: 'ANTHROPIC:MAIN-MODEL' })
    expect(getModel('model')).toBe('anthropic:main-model')
  })

  test('utilityModel falls back to model and overrides when set', () => {
    useSettings({ model: 'anthropic:main-model' })
    expect(getUtilityModel()).toBe('anthropic:main-model')
    useSettings({
      model: 'anthropic:main-model',
      utilityModel: 'anthropic:utility-model',
    })
    expect(getUtilityModel()).toBe('anthropic:utility-model')
  })

  test('subagentModel falls back to model and overrides when set', () => {
    useSettings({ model: 'anthropic:main-model' })
    expect(getModel('subagentModel')).toBe('anthropic:main-model')
    useSettings({
      model: 'anthropic:main-model',
      subagentModel: 'anthropic:sub-model',
    })
    expect(getModel('subagentModel')).toBe('anthropic:sub-model')
  })

  test('advisorModel is undefined when unset and parsed when set', () => {
    useSettings({ model: 'anthropic:main-model' })
    expect(getModel('advisorModel')).toBeUndefined()
    expect(getModelOrNull('advisorModel')).toBeUndefined()
    useSettings({
      model: 'anthropic:main-model',
      advisorModel: 'anthropic:advisor-model',
    })
    expect(getModel('advisorModel')).toBe('anthropic:advisor-model')
  })

  test('role resolution follows settings changes without resetting the registry', () => {
    useSettings({ model: 'anthropic:main-model' })
    expect(getMainLoopModel()).toBe('anthropic:main-model')
    cfg!.set({ providers, model: 'anthropic:sub-model' })
    expect(getMainLoopModel()).toBe('anthropic:sub-model')
    expect(getUtilityModel()).toBe('anthropic:sub-model')
    expect(getModel('subagentModel')).toBe('anthropic:sub-model')
  })

  test('resolveAgentModel resolves explicit roles and defaults to subagentModel', () => {
    useSettings({
      model: 'anthropic:main-model',
      subagentModel: 'anthropic:sub-model',
      advisorModel: 'anthropic:advisor-model',
    })
    expect(resolveAgentModel('subagentModel', 'anthropic:main-model')).toBe(
      'anthropic:sub-model',
    )
    expect(resolveAgentModel(undefined, 'anthropic:main-model')).toBe(
      'anthropic:sub-model',
    )
    expect(resolveAgentModel('advisorModel', 'anthropic:main-model')).toBe(
      'anthropic:advisor-model',
    )
    useSettings({ model: 'anthropic:main-model' })
    expect(resolveAgentModel(undefined, 'anthropic:main-model')).toBe(
      'anthropic:main-model',
    )
  })
})
