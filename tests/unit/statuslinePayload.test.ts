import { describe, expect, mock, test } from 'bun:test'

const actualEffort = await import('../../src/utils/effort.js')

mock.module('../../src/utils/effort.js', () => ({
  ...actualEffort,
  modelSupportsEffort: (model: string) => model === 'fake:effort-model',
  getDisplayedEffortLevel: () => 'high',
}))

const { buildStatusLineCommandInput } =
  await import('../../src/statusline/payload.js')

describe('statusline payload model effort', () => {
  test('includes effort for effort-capable models', () => {
    const input = buildStatusLineCommandInput([], [], 'fake:effort-model')
    expect(input.model.effort).toBe('high')
  })

  test('omits effort for models without effort levels', () => {
    const input = buildStatusLineCommandInput([], [], 'fake:plain-model')
    expect('effort' in input.model).toBe(false)
  })
})
