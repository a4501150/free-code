import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { AssistantMessage } from '../../src/types/message.js'
import {
  createAssistantAPIErrorMessage,
  createAssistantMessage,
  countAssistantTurns,
} from '../../src/utils/messages.js'
import {
  getConfigDirOverride,
  setConfigDirOverride,
} from '../../src/utils/envUtils.js'
import { resetSettingsCache } from '../../src/utils/settings/settingsCache.js'
import { resetProviderRegistry } from '../../src/utils/model/providerRegistry.js'
import { getModelMaxAgentTurn } from '../../src/utils/context.js'
import { shouldAutoCompact } from '../../src/services/compact/autoCompact.js'

function assistantMessage(
  id: string,
  opts?: { toolUse?: boolean; virtual?: boolean },
): AssistantMessage {
  const message = createAssistantMessage({
    content: opts?.toolUse
      ? [{ type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: {} }]
      : 'ok',
    ...(opts?.virtual ? { isVirtual: true as const } : {}),
  })
  return {
    ...message,
    message: { ...message.message, id, model: 'gpt-6.3-astra' },
  }
}

const MODEL_SETTINGS = JSON.stringify({
  model: 'test:limited',
  providers: {
    test: {
      type: 'openai-responses',
      models: [
        { id: 'limited', contextWindow: 512000, maxAgentTurn: 100 },
        { id: 'unlimited', contextWindow: 512000 },
        { id: 'two', contextWindow: 512000, maxAgentTurn: 2 },
        { id: 'degenerate', contextWindow: 512000, maxAgentTurn: 1 },
        { id: 'fractional', contextWindow: 512000, maxAgentTurn: 2.5 },
      ],
    },
  },
})

let configDir: string
let previousConfigDir: string | null = null

function setupConfig(): void {
  previousConfigDir = getConfigDirOverride()
  configDir = mkdtempSync(join(tmpdir(), 'max-agent-turn-'))
  setConfigDirOverride(configDir)
  writeConfig(JSON.stringify({ autoCompactEnabled: true }))
  writeFileSync(join(configDir, 'modelSettings.json'), MODEL_SETTINGS)
  resetSettingsCache()
  resetProviderRegistry()
}

function writeConfig(content: string): void {
  writeFileSync(join(configDir, 'freecode.json'), content)
}

function cleanupConfig(): void {
  resetProviderRegistry()
  setConfigDirOverride(previousConfigDir)
  resetSettingsCache()
  rmSync(configDir, { recursive: true, force: true })
}

describe('countAssistantTurns', () => {
  test('counts one turn per assistant response even when blocks share a message id', () => {
    const messages = [
      assistantMessage('msg_1'),
      assistantMessage('msg_2'),
      assistantMessage('msg_2', { toolUse: true }),
    ]
    expect(countAssistantTurns(messages)).toBe(2)
  })

  test('tool-use-only replies count as turns', () => {
    const messages = [
      assistantMessage('msg_1', { toolUse: true }),
      assistantMessage('msg_2', { toolUse: true }),
    ]
    expect(countAssistantTurns(messages)).toBe(2)
  })

  test('ignores virtual and synthetic API-error messages', () => {
    const error = createAssistantAPIErrorMessage({ content: 'API Error' })
    const messages = [
      assistantMessage('msg_1'),
      assistantMessage('msg_2', { virtual: true }),
      error,
    ]
    expect(countAssistantTurns(messages)).toBe(1)
  })

  test('counts idless responses individually', () => {
    const messages = [assistantMessage(''), assistantMessage('')]
    expect(countAssistantTurns(messages)).toBe(2)
  })
})

describe('getModelMaxAgentTurn', () => {
  beforeEach(setupConfig)
  afterEach(cleanupConfig)

  test('reads the per-model value from modelSettings.json', () => {
    expect(getModelMaxAgentTurn('test:limited')).toBe(100)
    expect(getModelMaxAgentTurn('test:two')).toBe(2)
    expect(getModelMaxAgentTurn('test:unlimited')).toBeUndefined()
  })

  test('ignores invalid caps', () => {
    expect(getModelMaxAgentTurn('test:degenerate')).toBeUndefined()
    expect(getModelMaxAgentTurn('test:fractional')).toBeUndefined()
  })
})

describe('shouldAutoCompact with maxAgentTurn', () => {
  beforeEach(setupConfig)
  afterEach(cleanupConfig)

  test('triggers one turn before the provider cap', async () => {
    const belowCap = Array.from({ length: 98 }, (_, i) =>
      assistantMessage(`msg_${i}`),
    )
    expect(await shouldAutoCompact(belowCap, 'test:limited')).toBe(false)

    const atTrigger = [...belowCap, assistantMessage('msg_98')]
    expect(await shouldAutoCompact(atTrigger, 'test:limited')).toBe(true)
  })

  test('does nothing when the model has no maxAgentTurn', async () => {
    const messages = Array.from({ length: 150 }, (_, i) =>
      assistantMessage(`msg_${i}`),
    )
    expect(await shouldAutoCompact(messages, 'test:unlimited')).toBe(false)
  })

  test('respects autoCompactEnabled=false', async () => {
    writeConfig(JSON.stringify({ autoCompactEnabled: false }))
    resetSettingsCache()
    const messages = Array.from({ length: 99 }, (_, i) =>
      assistantMessage(`msg_${i}`),
    )
    expect(await shouldAutoCompact(messages, 'test:limited')).toBe(false)
  })

  test('recursion guards still suppress compact-sourced queries', async () => {
    const messages = Array.from({ length: 99 }, (_, i) =>
      assistantMessage(`msg_${i}`),
    )
    expect(await shouldAutoCompact(messages, 'test:limited', 'compact')).toBe(
      false,
    )
    expect(
      await shouldAutoCompact(messages, 'test:limited', 'session_memory'),
    ).toBe(false)
  })
})
