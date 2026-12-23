import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { getUnifiedInstalledItems } from '../../src/components/panels/PluginDialog/managePluginsModel.js'
import {
  getConfigDirOverride,
  setConfigDirOverride,
} from '../../src/utils/envUtils.js'

let configDir: string
let previousConfigDir: string | undefined

beforeEach(async () => {
  previousConfigDir = getConfigDirOverride() ?? undefined
  configDir = await mkdtemp(join(tmpdir(), 'plugin-installed-'))
  setConfigDirOverride(configDir)
})

afterEach(() => {
  setConfigDirOverride(previousConfigDir ?? null)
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
