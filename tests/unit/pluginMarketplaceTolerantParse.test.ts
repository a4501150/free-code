import { describe, expect, test } from 'bun:test'
import { TolerantPluginMarketplaceSchema } from '../../src/utils/plugins/marketplaceManager.js'

const baseMarketplace = {
  name: 'test-marketplace',
  owner: { name: 'Test' },
}

describe('TolerantPluginMarketplaceSchema', () => {
  test('skips invalid plugin entries instead of failing the marketplace', () => {
    const result = TolerantPluginMarketplaceSchema.safeParse({
      ...baseMarketplace,
      plugins: [
        { name: 'good', source: { source: 'github', repo: 'owner/repo' } },
        {
          name: 'xcode',
          source: {
            source: 'command',
            command: 'xcrun agent plugin path --plugin-format claude',
            mode: 'link',
          },
        },
        { name: 'also-good', source: './also-good' },
      ],
    })

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.name).toBe('test-marketplace')
      expect(result.data.owner).toEqual({ name: 'Test' })
      expect(result.data.plugins.map(p => p.name)).toEqual([
        'good',
        'also-good',
      ])
      expect(result.data.plugins[0]?.source).toEqual({
        source: 'github',
        repo: 'owner/repo',
      })
      expect(result.data.plugins[0]?.strict).toBe(true)
    }
  })

  test('keeps the marketplace when every plugin entry is invalid', () => {
    const result = TolerantPluginMarketplaceSchema.safeParse({
      ...baseMarketplace,
      plugins: [{ name: 'broken', source: { source: 'unknown-source' } }],
    })

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.plugins).toEqual([])
    }
  })

  test('still rejects invalid top-level marketplace fields', () => {
    const result = TolerantPluginMarketplaceSchema.safeParse({
      name: 'bad name',
      owner: { name: 'Test' },
      plugins: [],
    })

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.map(i => i.path.join('.'))).toContain('name')
    }
  })

  test('still rejects a non-array plugins field', () => {
    const result = TolerantPluginMarketplaceSchema.safeParse({
      ...baseMarketplace,
      plugins: 'not-an-array',
    })

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.map(i => i.path.join('.'))).toContain(
        'plugins',
      )
    }
  })
})
