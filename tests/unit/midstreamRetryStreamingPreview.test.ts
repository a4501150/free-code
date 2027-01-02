import { describe, expect, test } from 'bun:test'
import {
  createSystemAPIErrorMessage,
  handleMessageFromStream,
  type StreamingThinking,
  type StreamingToolUse,
} from '../../src/utils/messages.js'
import type { Message, StreamEvent } from '../../src/types/message.js'

function streamEvent(event: StreamEvent['event']): StreamEvent {
  return { type: 'stream_event', event }
}

function apiErrorMessage(): Message {
  return createSystemAPIErrorMessage(
    { message: 'Request timed out' },
    1000,
    1,
    5,
  )
}

function messageStart(): StreamEvent {
  return streamEvent({
    type: 'message_start',
    message: {
      id: 'msg_retry',
      type: 'message',
      role: 'assistant',
      content: [],
      model: 'test-model',
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  } as StreamEvent['event'])
}

function harness() {
  let tools: StreamingToolUse[] = []
  let thinking: StreamingThinking | null = null
  let text: string | null = null
  const messages: Message[] = []
  return {
    send(event: Message | StreamEvent) {
      handleMessageFromStream(
        event,
        m => messages.push(m),
        () => {},
        () => {},
        updater => {
          tools = updater(tools)
        },
        undefined,
        updater => {
          thinking = updater(thinking)
        },
        undefined,
        updater => {
          text = updater(text)
        },
      )
    },
    get tools() {
      return tools
    },
    get thinking() {
      return thinking
    },
    get text() {
      return text
    },
    messages,
  }
}

describe('mid-stream retry preview state', () => {
  test('retry notice drops pending tool uses and streaming reasoning', () => {
    const h = harness()
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'reasoning', text: '' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'stale thought' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'tool_use',
          id: 'stale_write',
          name: 'Write',
          input: {},
        },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"file_path":' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 2,
        content_block: { type: 'text', text: '' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'text_delta', text: 'stale text' },
      }),
    )
    expect(h.tools).toHaveLength(1)
    expect(h.thinking?.isStreaming).toBe(true)
    expect(h.text).toBe('stale text')

    h.send(apiErrorMessage())

    expect(h.tools).toEqual([])
    expect(h.thinking).toBeNull()
    expect(h.text).toBeNull()
  })

  test('message_start clears leftovers and index reuse updates only the new attempt', () => {
    const h = harness()
    // Attempt 1 stalls mid tool-use input.
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'reasoning', text: '' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'old' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'tool_use',
          id: 'old_write',
          name: 'Write',
          input: {},
        },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"old":true}' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 2,
        content_block: { type: 'text', text: '' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'text_delta', text: 'stale text' },
      }),
    )
    expect(h.tools).toHaveLength(1)
    expect(h.text).toBe('stale text')

    // Retried attempt restarts block indices from 0.
    h.send(messageStart())
    expect(h.tools).toEqual([])
    expect(h.thinking).toBeNull()
    expect(h.text).toBeNull()

    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'reasoning', text: '' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'fresh' },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'tool_use',
          id: 'new_write',
          name: 'Write',
          input: {},
        },
      }),
    )
    h.send(
      streamEvent({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"fresh":true}' },
      }),
    )

    expect(h.tools).toHaveLength(1)
    expect(h.tools[0]?.contentBlock.id).toBe('new_write')
    expect(h.tools[0]?.unparsedToolInput).toBe('{"fresh":true}')
    expect(h.thinking?.thinking).toBe('fresh')
  })
})
