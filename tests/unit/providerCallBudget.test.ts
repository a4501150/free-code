import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, utimesSync } from 'fs'
import { getSessionId } from '../../src/bootstrap/state.js'
import { asAgentId, asSessionId } from '../../src/types/ids.js'
import type { AssistantMessage } from '../../src/types/message.js'
import type {
  ProviderAdapter,
  ResolvedProviderTarget,
} from '../../src/services/api/adapter.js'
import type { DomainMessageRequest } from '../../src/services/api/domain-transport.js'
import {
  createAssistantMessage,
  createAssistantAPIErrorMessage,
} from '../../src/utils/messages.js'
import { resetProviderRegistry } from '../../src/utils/model/providerRegistry.js'
import type { ConversationIdentity } from '../../src/utils/conversationIdentity.js'
import {
  cleanupProviderCallBudget,
  countAssistantTurns,
  getModelMaxAgentTurn,
  getProviderCallCount,
  getProviderCallCountPath,
  resetProviderCallBudgetCacheForTests,
  shouldCompactForProviderTurnBudget,
  wrapAdapterForCallBudget,
} from '../../src/services/compact/providerCallBudget/index.js'
import { recordProviderCall } from '../../src/services/compact/providerCallBudget/store.js'
import { shouldAutoCompact } from '../../src/services/compact/autoCompact.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

function assistantMessage(id: string): AssistantMessage {
  const message = createAssistantMessage({ content: 'ok' })
  return {
    ...message,
    message: { ...message.message, id, model: 'gpt-6.3-astra' },
  }
}

const MODEL_SETTINGS = {
  model: 'test:limited',
  providers: {
    test: {
      type: 'openai-responses',
      models: [
        { id: 'limited', contextWindow: 512000, maxAgentTurn: 100 },
        {
          id: 'both',
          contextWindow: 512000,
          maxAgentTurn: 10,
        },
        { id: 'small', contextWindow: 512000, maxAgentTurn: 5 },
        { id: 'unlimited', contextWindow: 512000 },
        { id: 'degenerate', contextWindow: 512000, maxAgentTurn: 1 },
        { id: 'fractional', contextWindow: 512000, maxAgentTurn: 2.5 },
      ],
    },
  },
}

let config: TestConfig

function setupConfig(): void {
  config = setupTestConfig({ ...MODEL_SETTINGS, autoCompactEnabled: true })
  resetProviderRegistry()
  resetProviderCallBudgetCacheForTests()
}

function cleanupConfig(): void {
  resetProviderCallBudgetCacheForTests()
  resetProviderRegistry()
  config.restore()
}

function makeIdentity(
  cacheKey: string,
  conversationId = cacheKey,
): ConversationIdentity {
  return {
    conversationId: asSessionId(conversationId),
    cacheKey,
  }
}

function makeAdapter(): ProviderAdapter {
  return {
    providerType: 'openai-responses',
    createStream: async () => ({}),
    createMessage: async () => ({}),
    countTokens: async () => null,
  } as unknown as ProviderAdapter
}

function makeProvider(
  providerName: string,
  maxAgentTurn?: number,
): ResolvedProviderTarget {
  return {
    providerName,
    config: {
      type: 'openai-responses',
      models: [
        maxAgentTurn === undefined ? { id: 'm' } : { id: 'm', maxAgentTurn },
      ],
      auth: { active: 'apiKey' },
    },
  } as unknown as ResolvedProviderTarget
}

function makeRequest(cacheKey?: string): DomainMessageRequest {
  return {
    model: 'm',
    messages: [],
    ...(cacheKey !== undefined ? { cacheKey } : {}),
  } as unknown as DomainMessageRequest
}

describe('providerCallBudget store', () => {
  beforeEach(setupConfig)
  afterEach(cleanupConfig)

  test('persists call counts per provider and cache key across cache resets', () => {
    recordProviderCall('pirten', 'session-a')
    recordProviderCall('pirten', 'session-a')
    recordProviderCall('pirten', 'session-b')
    expect(getProviderCallCount('pirten', 'session-a')).toBe(2)
    expect(getProviderCallCount('pirten', 'session-b')).toBe(1)

    // Simulated restart/resume: in-memory cache dropped, disk log remains.
    resetProviderCallBudgetCacheForTests()
    expect(getProviderCallCount('pirten', 'session-a')).toBe(2)
    expect(getProviderCallCount('pirten', 'session-b')).toBe(1)
  })

  test('seeds a missing log from assistant turns and keeps counting retries', () => {
    const identity = makeIdentity('legacy-session')
    const messages = [assistantMessage('m1'), assistantMessage('m2')]
    // maxAgentTurn 5 -> trigger at 4; 2 turns is below.
    expect(
      shouldCompactForProviderTurnBudget({
        messages,
        model: 'test:small',
        identity,
      }),
    ).toBe(false)
    expect(getProviderCallCount('test', 'legacy-session')).toBe(2)

    // Two retry/fork attempts leave no assistant messages but are counted.
    recordProviderCall('test', 'legacy-session')
    recordProviderCall('test', 'legacy-session')
    expect(getProviderCallCount('test', 'legacy-session')).toBe(4)
    expect(
      shouldCompactForProviderTurnBudget({
        messages,
        model: 'test:small',
        identity,
      }),
    ).toBe(true)
  })

  test('cleanup removes old logs and keeps recent ones', async () => {
    recordProviderCall('test', 'old-session')
    const oldPath = getProviderCallCountPath('test', 'old-session')
    const oldTime = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    utimesSync(oldPath, oldTime, oldTime)

    recordProviderCall('test', 'new-session')
    const newPath = getProviderCallCountPath('test', 'new-session')

    await cleanupProviderCallBudget(new Date(Date.now() - 24 * 60 * 60 * 1000))
    expect(existsSync(oldPath)).toBe(false)
    expect(existsSync(newPath)).toBe(true)
  })
})

describe('wrapAdapterForCallBudget', () => {
  beforeEach(setupConfig)
  afterEach(cleanupConfig)

  test('counts every adapter attempt for providers that declare a cap', async () => {
    const wrapped = wrapAdapterForCallBudget(makeAdapter())
    const provider = makeProvider('capped', 5)
    const signal = new AbortController().signal

    await wrapped.createStream(provider, makeRequest('sess-1'), signal)
    await wrapped.createStream(provider, makeRequest('sess-1'), signal)
    await wrapped.createMessage(provider, makeRequest('sess-1'), signal)
    expect(getProviderCallCount('capped', 'sess-1')).toBe(3)
  })

  test('does not write logs for providers without maxAgentTurn', async () => {
    const wrapped = wrapAdapterForCallBudget(makeAdapter())
    const provider = makeProvider('uncapped')
    await wrapped.createStream(
      provider,
      makeRequest('sess-uncapped'),
      new AbortController().signal,
    )
    expect(
      existsSync(getProviderCallCountPath('uncapped', 'sess-uncapped')),
    ).toBe(false)
  })

  test('falls back to the current session id when request.cacheKey is absent', async () => {
    const wrapped = wrapAdapterForCallBudget(makeAdapter())
    const provider = makeProvider('capped', 5)
    await wrapped.createMessage(
      provider,
      makeRequest(),
      new AbortController().signal,
    )
    expect(getProviderCallCount('capped', getSessionId())).toBe(1)
  })
})

describe('shouldCompactForProviderTurnBudget', () => {
  beforeEach(setupConfig)
  afterEach(cleanupConfig)

  test('assistant-turn ceiling still triggers one turn early', () => {
    const identity = makeIdentity('turns-only')
    const below = Array.from({ length: 3 }, (_, i) => assistantMessage(`m${i}`))
    expect(
      shouldCompactForProviderTurnBudget({
        messages: below,
        model: 'test:small',
        identity,
      }),
    ).toBe(false)
    const atTrigger = [...below, assistantMessage('m4')]
    expect(
      shouldCompactForProviderTurnBudget({
        messages: atTrigger,
        model: 'test:small',
        identity,
      }),
    ).toBe(true)
  })

  test('API-call ceiling triggers first when calls outpace assistant turns', () => {
    const identity = makeIdentity('calls-only')
    const messages = [assistantMessage('m1')]
    // maxAgentTurn 5 -> trigger at 4; seed to 1 first, then add 3 calls.
    expect(
      shouldCompactForProviderTurnBudget({
        messages,
        model: 'test:small',
        identity,
      }),
    ).toBe(false)
    recordProviderCall('test', 'calls-only')
    recordProviderCall('test', 'calls-only')
    recordProviderCall('test', 'calls-only')
    expect(getProviderCallCount('test', 'calls-only')).toBe(4)
    expect(
      shouldCompactForProviderTurnBudget({
        messages,
        model: 'test:small',
        identity,
      }),
    ).toBe(true)
  })

  test('either metric reaching the shared cap triggers (whichever is first)', () => {
    // Same model (test:small, maxAgentTurn 5) triggered by turns first.
    expect(
      shouldCompactForProviderTurnBudget({
        messages: Array.from({ length: 4 }, (_, i) =>
          assistantMessage(`m${i}`),
        ),
        model: 'test:small',
        identity: makeIdentity('both-turn-first'),
      }),
    ).toBe(true)

    // Triggered by API calls first while assistant turns stay low.
    const callsIdentity = makeIdentity('both-calls-first')
    for (let i = 0; i < 4; i++) recordProviderCall('test', 'both-calls-first')
    expect(
      shouldCompactForProviderTurnBudget({
        messages: [assistantMessage('m1')],
        model: 'test:small',
        identity: callsIdentity,
      }),
    ).toBe(true)
  })

  test('forked agents sharing the parent cache key never trigger compaction', () => {
    const parentIdentity = makeIdentity('parent-session')
    for (let i = 0; i < 99; i++) {
      recordProviderCall('test', parentIdentity.cacheKey)
    }
    const forkIdentity: ConversationIdentity = {
      conversationId: asAgentId('agent-fork-child'),
      parentSessionId: asSessionId('parent-session'),
      cacheKey: parentIdentity.cacheKey,
    }
    expect(
      shouldCompactForProviderTurnBudget({
        messages: Array.from({ length: 99 }, (_, i) =>
          assistantMessage(`m${i}`),
        ),
        model: 'test:limited',
        identity: forkIdentity,
      }),
    ).toBe(false)
  })

  test('a fresh session cache key starts a new counter', () => {
    recordProviderCall('test', 'old-session')
    expect(getProviderCallCount('test', 'old-session')).toBe(1)
    expect(getProviderCallCount('test', 'new-session')).toBe(0)

    const identity = makeIdentity('new-session')
    expect(
      shouldCompactForProviderTurnBudget({
        messages: Array.from({ length: 98 }, (_, i) =>
          assistantMessage(`m${i}`),
        ),
        model: 'test:limited',
        identity,
      }),
    ).toBe(false)
  })

  test('shouldAutoCompact wires the shared budget into compaction', async () => {
    const identity = makeIdentity('auto-compact')
    const messages = [assistantMessage('m1')]
    for (let i = 0; i < 99; i++) {
      recordProviderCall('test', 'auto-compact')
    }
    expect(
      await shouldAutoCompact(messages, 'test:limited', undefined, identity),
    ).toBe(true)
  })
})

describe('moved helpers', () => {
  beforeEach(setupConfig)
  afterEach(cleanupConfig)

  test('countAssistantTurns ignores synthetic API errors and dedupes response ids', () => {
    const error = createAssistantAPIErrorMessage({ content: 'API Error' })
    expect(
      countAssistantTurns([
        assistantMessage('m1'),
        assistantMessage('m1'),
        error,
      ]),
    ).toBe(1)
  })

  test('getModelMaxAgentTurn validates caps', () => {
    expect(getModelMaxAgentTurn('test:limited')).toBe(100)
    expect(getModelMaxAgentTurn('test:unlimited')).toBeUndefined()
    expect(getModelMaxAgentTurn('test:degenerate')).toBeUndefined()
    expect(getModelMaxAgentTurn('test:fractional')).toBeUndefined()
  })
})
