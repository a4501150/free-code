/**
 * Regression tests: an interrupted decode must cancel, not return partial
 * content. Provider adapters synthesize `content_block_stop` in their error
 * path; before the fix that yielded a "complete" assistant message from
 * partial text, and compaction accepted it as a valid summary.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import {
  getEmptyToolPermissionContext,
  type ToolUseContext,
} from '../../src/Tool.js'
import { queryModelWithStreaming } from '../../src/services/api/claude.js'
import { DomainUserAbortError } from '../../src/services/api/domain-errors.js'
import { streamCompactSummary } from '../../src/services/compact/compact.js'
import { enableConfigs } from '../../src/utils/config.js'
import {
  initProviderRegistry,
  resetProviderRegistry,
} from '../../src/utils/model/providerRegistry.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import { asSystemPrompt } from '../../src/utils/systemPromptType.js'
import { createUserMessage } from '../../src/utils/messages.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

// NODE_ENV=test makes withStreamingVCR buffer the whole stream before
// yielding any event, which blocks a pull-driven abort test.
function bypassStreamingVCR(): () => void {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'development'
  return () => {
    if (previous === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = previous
    }
  }
}

function setupOpenAIProvider(): void {
  resetProviderRegistry()
  const providers: Record<string, ProviderConfig> = {
    openai: {
      type: 'openai-chat-completions',
      baseUrl: 'http://openai.test',
      auth: { active: 'apiKey', apiKey: { key: 'test-key' } },
      models: [{ id: 'gpt-test' }],
    },
  }
  initProviderRegistry(providers)
}

/**
 * Mock fetch whose stream emits one partial text chunk and then errors when
 * the request signal aborts — the same path a real aborted fetch takes.
 */
function installAbortablePartialStreamFetch(): () => void {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const signal = init?.signal
    const encoder = new TextEncoder()
    const abortError = () => new DOMException('Aborted', 'AbortError')
    let onAbort: (() => void) | undefined
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"partial summary"},"finish_reason":null}]}\n\n',
          ),
        )
        if (signal?.aborted) {
          controller.error(abortError())
          return
        }
        onAbort = () => controller.error(abortError())
        signal?.addEventListener('abort', onAbort, { once: true })
      },
      cancel() {
        if (onAbort) signal?.removeEventListener('abort', onAbort)
      },
    })
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }) as unknown as typeof globalThis.fetch
  return () => {
    globalThis.fetch = originalFetch
  }
}

function createMinimalContext(
  abortController: AbortController,
): ToolUseContext {
  const appState = {
    toolPermissionContext: getEmptyToolPermissionContext(),
    fastMode: false,
    mcp: { tools: [], clients: [] },
    sessionHooks: new Map(),
  }
  return {
    options: {
      commands: [],
      debug: false,
      mainLoopModel: 'openai:gpt-test',
      tools: [],
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: true,
      agentDefinitions: {
        activeAgents: [],
        allAgents: [],
        allowedAgentTypes: [],
      },
    },
    abortController,
    readFileState: new Map(),
    getAppState: () => appState,
    setAppState: () => {},
    setInProgressToolUseIDs: () => {},
    setResponseLength: () => {},
    updateFileHistoryState: () => {},
  } as unknown as ToolUseContext
}

describe('aborted decode does not surface partial content', () => {
  afterEach(() => {
    resetProviderRegistry()
  })

  test('queryModelWithStreaming yields no assistant message after abort', async () => {
    const abortController = new AbortController()
    const yielded: any[] = []
    let restoreVCR: (() => void) | undefined
    let restoreFetch: (() => void) | undefined
    try {
      setupOpenAIProvider()
      enableConfigs()
      restoreVCR = bypassStreamingVCR()
      restoreFetch = installAbortablePartialStreamFetch()
      for await (const message of queryModelWithStreaming({
        messages: [createUserMessage({ content: 'hi' })],
        systemPrompt: asSystemPrompt([]),
        thinkingConfig: { type: 'disabled' },
        tools: [],
        signal: abortController.signal,
        options: {
          getToolPermissionContext: async () => getEmptyToolPermissionContext(),
          model: 'openai:gpt-test',
          isNonInteractiveSession: true,
          querySource: 'repl_main_thread',
          agents: [],
          allowedAgentTypes: [],
          hasAppendSystemPrompt: false,
          mcpTools: [],
        },
      })) {
        yielded.push(message)
        if (
          message.type === 'stream_event' &&
          message.event.type === 'content_block_delta' &&
          message.event.delta?.type === 'text_delta'
        ) {
          abortController.abort()
        }
      }
    } finally {
      restoreFetch?.()
      restoreVCR?.()
    }

    const assistantTexts = yielded
      .filter(message => message.type === 'assistant')
      .flatMap((message: any) =>
        Array.isArray(message.message.content)
          ? message.message.content
              .filter((block: any) => block.type === 'text')
              .map((block: any) => block.text)
          : [],
      )
    expect(assistantTexts).not.toContain('partial summary')
    expect(assistantTexts).toEqual([])
  })

  test('streamCompactSummary rejects with user abort instead of returning the partial summary', async () => {
    const abortController = new AbortController()
    const messages = [createUserMessage({ content: 'hi' })]
    let config: TestConfig | undefined
    let restoreVCR: (() => void) | undefined
    let restoreFetch: (() => void) | undefined
    try {
      setupOpenAIProvider()
      config = setupTestConfig({ compactStreamingRetry: true })
      enableConfigs()
      restoreVCR = bypassStreamingVCR()
      restoreFetch = installAbortablePartialStreamFetch()
      const context = createMinimalContext(abortController)
      // Abort as soon as the partial summary text has been decoded — the exact
      // spot where the old code accepted it as the summary.
      context.setResponseLength = updater => {
        if (typeof updater === 'function' && updater(0) > 0) {
          abortController.abort()
        }
      }
      const result = streamCompactSummary({
        messages,
        summaryRequest: createUserMessage({ content: 'Summarize.' }),
        context,
        cacheSafeParams: {
          systemPrompt: asSystemPrompt([]),
          userContext: {},
          systemContext: {},
          toolUseContext: context,
          forkContextMessages: messages,
        },
      })
      await expect(result).rejects.toBeInstanceOf(DomainUserAbortError)
    } finally {
      restoreFetch?.()
      restoreVCR?.()
      config?.restore()
    }
  })
})
