import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  RUN_CODE_TOOL_NAME,
  isToolExposedToModel,
} from '../../src/services/toolCatalog/exposure.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

let config: TestConfig

beforeEach(() => {
  config = setupTestConfig()
})

afterEach(() => {
  config.restore()
})

function useSettings(settings: Record<string, unknown>) {
  config.set(settings)
}

describe('tool exposure', () => {
  test('default: built-ins exposed, MCP cataloged', async () => {
    await useSettings({})
    expect(isToolExposedToModel({ name: 'Bash', isMcp: false })).toBe(true)
    expect(isToolExposedToModel({ name: 'mcp__srv__a', isMcp: true })).toBe(
      false,
    )
  })

  test('mcpServers entry with alwaysLoad skips the catalog', async () => {
    await useSettings({
      mcpServers: {
        srv: { command: 'x', alwaysLoad: true },
        other: { command: 'y' },
      },
    })
    expect(
      isToolExposedToModel({
        name: 'mcp__srv__a',
        isMcp: true,
        mcpInfo: { serverName: 'srv', toolName: 'a' },
      }),
    ).toBe(true)
    expect(
      isToolExposedToModel({
        name: 'mcp__other__b',
        isMcp: true,
        mcpInfo: { serverName: 'other', toolName: 'b' },
      }),
    ).toBe(false)
  })

  test('lazyTools hides named built-ins but never the dispatcher', async () => {
    await useSettings({ lazyTools: ['Bash', RUN_CODE_TOOL_NAME] })
    expect(isToolExposedToModel({ name: 'Bash', isMcp: false })).toBe(false)
    expect(isToolExposedToModel({ name: 'Read', isMcp: false })).toBe(true)
    expect(
      isToolExposedToModel({ name: RUN_CODE_TOOL_NAME, isMcp: false }),
    ).toBe(true)
  })

  test('disableMcpToolCatalog exposes everything again', async () => {
    await useSettings({
      lazyTools: ['Bash'],
      disableMcpToolCatalog: true,
    })
    expect(isToolExposedToModel({ name: 'Bash', isMcp: false })).toBe(true)
    expect(isToolExposedToModel({ name: 'mcp__srv__a', isMcp: true })).toBe(
      true,
    )
  })
})
