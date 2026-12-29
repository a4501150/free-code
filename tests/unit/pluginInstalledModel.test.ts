import { afterEach, beforeEach, expect, test } from 'bun:test'
import { getUnifiedInstalledItems } from '../../src/components/panels/PluginDialog/managePluginsModel.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

let config: TestConfig

beforeEach(() => {
  config = setupTestConfig()
})

afterEach(() => {
  config.restore()
})

const baseArgs = {
  pluginStates: [],
  pluginErrors: [],
  pendingToggles: new Map(),
  flaggedPlugins: {},
}

test('standalone MCP servers are not listed as installed plugins', () => {
  const items = getUnifiedInstalledItems({
    ...baseArgs,
    mcpClients: [
      {
        name: 'munim-computer-use',
        type: 'failed',
        config: { scope: 'user' },
      },
      {
        name: 'agent-browser',
        type: 'failed',
        config: { scope: 'dynamic' },
      },
    ] as never,
  })

  expect(items).toEqual([])
})

test('plugin-owned MCP servers still render under their plugin', () => {
  const items = getUnifiedInstalledItems({
    ...baseArgs,
    pluginStates: [
      {
        plugin: { name: 'myplug', manifest: {} },
        marketplace: 'mkt',
        scope: 'user',
      },
      {
        plugin: { name: 'other', manifest: {} },
        marketplace: 'mkt',
        scope: 'user',
      },
    ] as never,
    mcpClients: [
      {
        name: 'plugin:myplug:server',
        type: 'failed',
        config: { scope: 'user' },
      },
    ] as never,
  })

  expect(items.map(item => [item.type, item.name, item.indented])).toEqual([
    ['plugin', 'myplug', undefined],
    ['mcp', 'server', true],
    ['plugin', 'other', undefined],
  ])
})
