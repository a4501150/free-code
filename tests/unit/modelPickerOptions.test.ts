import { afterEach, describe, expect, test } from 'bun:test'
import {
  buildGroupSelectOptions,
  getDefaultEffortLevelForOption,
  getInitialFocusValue,
  getInitialModelValue,
  getInitialTabIndex,
} from '../../src/components/panels/ModelPickerDialog/modelPickerModel.js'
import { modelDisplayString } from '../../src/utils/model/modelDisplay.js'
import { getGroupedModelOptions } from '../../src/utils/model/modelOptions.js'
import { resetProviderRegistry } from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

const providers: Record<string, ProviderConfig> = {
  alpha: {
    type: 'anthropic',
    auth: { active: 'apiKey', apiKey: { key: 'k' } },
    models: [
      { id: 'a1', label: 'Alpha One' },
      { id: 'a2', label: 'Alpha Two' },
    ],
  },
  beta: {
    type: 'anthropic',
    auth: { active: 'apiKey', apiKey: { key: 'k' } },
    models: [{ id: 'b1', label: 'Beta One' }],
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

describe('model picker options', () => {
  test('omits the duplicate Default entry', () => {
    useSettings({ model: 'beta:b1' })
    const groups = getGroupedModelOptions()
    expect(groups.map(g => g.provider)).toEqual(['Alpha', 'Beta'])
    expect(groups.flatMap(g => g.options).map(o => o.value)).toEqual([
      'alpha:a1',
      'alpha:a2',
      'beta:b1',
    ])
    expect(
      groups.flatMap(g => g.options).some(o => /default/i.test(o.label)),
    ).toBe(false)
  })

  test('opens on the configured model in its provider tab', () => {
    useSettings({ model: 'beta:b1' })
    const initialValue = getInitialModelValue(null)
    expect(initialValue).toBe('beta:b1')

    const groups = getGroupedModelOptions()
    const options = buildGroupSelectOptions({ groups, initialValue })
    expect(getInitialTabIndex(options, initialValue)).toBe(1)
    expect(options[1]!.some(o => o.value === 'beta:b1')).toBe(true)
    expect(getInitialFocusValue(options[1]!, initialValue)).toBe('beta:b1')
  })

  test('resolves an explicit initial model to its canonical form', () => {
    useSettings({ model: 'beta:b1' })
    expect(getInitialModelValue('ALPHA:A1')).toBe('alpha:a1')
  })

  test('null model display names the resolved model without Default wording', () => {
    useSettings({ model: 'beta:b1' })
    const label = modelDisplayString(null)
    expect(label).toBe('Beta One')
    expect(label).not.toMatch(/default/i)
  })

  test('handles an empty registry without throwing', () => {
    useSettings({ providers: {} })
    expect(getInitialModelValue(null)).toBe('')
    expect(getGroupedModelOptions()).toEqual([])
    expect(buildGroupSelectOptions({ groups: [], initialValue: '' })).toEqual(
      [],
    )
    expect(getDefaultEffortLevelForOption(undefined)).toBe('high')
    expect(modelDisplayString(null)).toBe('No models configured')
  })

  test('handles models present with no model configured', () => {
    useSettings()
    expect(getInitialModelValue(null)).toBe('')
    expect(getDefaultEffortLevelForOption(undefined)).toBe('high')
    expect(modelDisplayString(null)).toBe('No model configured')
  })
})
