import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentDefinition } from '../../src/tools/AgentTool/loadAgentsDir.js'
import { resolveAgentModelDisplay } from '../../src/tools/AgentTool/agentDisplay.js'
import { formatAgentLine } from '../../src/tools/AgentTool/prompt.js'
import { resetProviderRegistry } from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

const providers: Record<string, ProviderConfig> = {
  anthropic: {
    type: 'anthropic',
    auth: { active: 'apiKey', apiKey: { key: 'k' } },
    models: [
      { id: 'claude-sonnet-4-5' },
      { id: 'claude-haiku-4-5' },
      { id: 'claude-opus-4-1' },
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

function testAgent(extra: Record<string, unknown> = {}): AgentDefinition {
  return {
    agentType: 'TestAgent',
    whenToUse: 'Does test things',
    source: 'built-in',
    baseDir: 'built-in',
    getSystemPrompt: () => '',
    ...extra,
  } as AgentDefinition
}

describe('agent model display', () => {
  test('agent listing lines carry no per-agent model tag', () => {
    useSettings({ model: 'anthropic:claude-sonnet-4-5' })
    const line = formatAgentLine(
      testAgent({ model: 'anthropic:claude-opus-4-1' }),
    )
    expect(line).toBe('- TestAgent: Does test things (Tools: All tools)')
    expect(line).not.toContain('Default model')
  })

  test('resolveAgentModelDisplay reflects the role settings', () => {
    useSettings({
      model: 'anthropic:claude-sonnet-4-5',
      subagentModel: 'anthropic:claude-haiku-4-5',
      advisorModel: 'anthropic:claude-opus-4-1',
    })
    expect(resolveAgentModelDisplay(testAgent())).toBe(
      'anthropic:claude-haiku-4-5',
    )
    expect(
      resolveAgentModelDisplay(testAgent({ modelRole: 'advisorModel' })),
    ).toBe('anthropic:claude-opus-4-1')
  })

  test('resolveAgentModelDisplay falls back to model when subagentModel is unset', () => {
    useSettings({ model: 'anthropic:claude-sonnet-4-5' })
    expect(resolveAgentModelDisplay(testAgent())).toBe(
      'anthropic:claude-sonnet-4-5',
    )
  })
})
