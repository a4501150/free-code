import { afterEach, describe, expect, test } from 'bun:test'
import { queryModelWithStreaming } from '../../src/services/api/claude.js'
import { getEmptyToolPermissionContext } from '../../src/Tool.js'
import { enableConfigs } from '../../src/utils/config.js'
import {
  initProviderRegistry,
  resetProviderRegistry,
} from '../../src/utils/model/providerRegistry.js'
import { setupTestConfig } from '../helpers/testConfig.js'
import { sleep } from '../helpers/wait-helpers.js'
import type { ProviderConfig } from '../../src/utils/settings/types.js'
import { asSystemPrompt } from '../../src/utils/systemPromptType.js'
import { createUserMessage } from '../../src/utils/messages.js'

function setupTestProvider(): void {
  resetProviderRegistry()
  const providers: Record<string, ProviderConfig> = {
    test: {
      type: 'openai-chat-completions',
      baseUrl: 'http://test.local/v1',
      auth: { active: 'apiKey', apiKey: { key: 'test-key' } },
      models: [{ id: 'chat-test' }],
    },
  }
  initProviderRegistry(providers)
}

function sseData(obj: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`)
}

function sseResponse(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function completeStream(text: string): Response {
  const encoder = new TextEncoder()
  return sseResponse(
    new ReadableStream({
      start(controller) {
        controller.enqueue(
          sseData({
            choices: [{ delta: { content: text }, finish_reason: 'stop' }],
          }),
        )
        controller.enqueue(
          sseData({
            choices: [],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
        )
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      },
    }),
  )
}

describe('OpenAI chat completions stream activity', () => {
  afterEach(() => {
    resetProviderRegistry()
  })

  test('opaque reasoning_details chunks reset the idle watchdog', async () => {
    setupTestProvider()
    enableConfigs()
    const config = setupTestConfig({ streamIdleTimeoutMs: 300 })

    const originalFetch = globalThis.fetch
    const originalNodeEnv = process.env.NODE_ENV
    // Streaming responses must not pass through VCR buffering under test env.
    process.env.NODE_ENV = 'development'

    let upstreamRequests = 0
    globalThis.fetch = (async () => {
      upstreamRequests++
      if (upstreamRequests > 1) {
        return completeStream('retried')
      }

      const encoder = new TextEncoder()
      let cancelled = false
      const tryEnqueue = (
        controller: ReadableStreamDefaultController<Uint8Array>,
        chunk: Uint8Array,
      ): void => {
        if (cancelled) return
        try {
          controller.enqueue(chunk)
        } catch {
          cancelled = true
        }
      }

      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          tryEnqueue(
            controller,
            sseData({
              choices: [
                {
                  delta: { reasoning_content: 'thinking begins' },
                  finish_reason: null,
                },
              ],
            }),
          )
          // Encrypted/opaque reasoning chunks yield no domain event, but the
          // wire is still active. Total gap between visible events exceeds the
          // 300ms idle timeout; each chunk gap stays well below it.
          for (let i = 0; i < 5; i++) {
            await sleep(80)
            tryEnqueue(
              controller,
              sseData({
                choices: [
                  {
                    delta: {
                      reasoning_details: [
                        { type: 'reasoning.encrypted', data: `opaque-${i}` },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              }),
            )
          }
          await sleep(80)
          tryEnqueue(
            controller,
            sseData({
              choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }],
            }),
          )
          tryEnqueue(
            controller,
            sseData({
              choices: [],
              usage: { prompt_tokens: 1, completion_tokens: 1 },
            }),
          )
          tryEnqueue(controller, encoder.encode('data: [DONE]\n\n'))
          if (!cancelled) controller.close()
        },
        cancel() {
          cancelled = true
        },
      })
      return sseResponse(stream)
    }) as unknown as typeof globalThis.fetch

    const yielded: Array<Record<string, unknown>> = []
    try {
      for await (const message of queryModelWithStreaming({
        messages: [createUserMessage({ content: 'hi' })],
        systemPrompt: asSystemPrompt([]),
        thinkingConfig: { type: 'disabled' },
        tools: [],
        signal: new AbortController().signal,
        options: {
          getToolPermissionContext: async () => getEmptyToolPermissionContext(),
          model: 'test:chat-test',
          isNonInteractiveSession: true,
          querySource: 'repl_main_thread',
          agents: [],
          allowedAgentTypes: [],
          hasAppendSystemPrompt: false,
          mcpTools: [],
        },
      })) {
        yielded.push(message as unknown as Record<string, unknown>)
      }
    } finally {
      config.restore()
      globalThis.fetch = originalFetch
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = originalNodeEnv
    }

    expect(upstreamRequests).toBe(1)
    expect(
      yielded.some(
        m =>
          m.type === 'system' &&
          (m as { subtype?: string }).subtype === 'api_error',
      ),
    ).toBe(false)
    const texts = yielded
      .filter(
        m =>
          m.type === 'assistant' &&
          (m as { isApiErrorMessage?: boolean }).isApiErrorMessage !== true,
      )
      .flatMap(
        m =>
          (
            m as {
              message?: { content?: Array<{ type?: string; text?: string }> }
            }
          ).message?.content ?? [],
      )
      .filter(b => b.type === 'text')
      .map(b => b.text ?? '')
      .join('')
    expect(texts).toBe('done')
  })
})
