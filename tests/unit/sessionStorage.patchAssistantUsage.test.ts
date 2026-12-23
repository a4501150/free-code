import { afterAll, describe, expect, test } from 'bun:test'
import { randomUUID, type UUID } from 'crypto'
import { readFileSync, rmSync } from 'fs'
import {
  flushSessionStorage,
  getAgentTranscriptPath,
  getTranscriptPath,
  patchTranscriptAssistantUsage,
  recordSidechainTranscript,
  recordTranscript,
  resetSessionFilePointer,
} from '../../src/utils/sessionStorage.js'
import { regenerateSessionId } from '../../src/bootstrap/state.js'
import { createUserMessage } from '../../src/utils/messages.js'
import { asAgentId } from '../../src/types/ids.js'
import type { AssistantMessage } from '../../src/types/message.js'

const created: string[] = []
process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'

afterAll(() => {
  delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  for (const file of created) rmSync(file, { force: true })
})

function makeStreamingAssistant(uuid: UUID): AssistantMessage {
  return {
    type: 'assistant',
    uuid,
    timestamp: new Date().toISOString(),
    modelId: 'google:gemini-4-neon',
    message: {
      id: `msg_gemini_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model: 'gemini-4-neon',
      content: [
        {
          type: 'tool_use',
          id: 'toolu_gemini_1',
          name: 'Bash',
          input: { command: 'echo ok' },
        },
      ],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
      },
    },
  } as unknown as AssistantMessage
}

describe('patchTranscriptAssistantUsage', () => {
  test('patches zero-usage assistant record in place even after a trailing tool_result lands', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const path = getTranscriptPath()
    created.push(path)

    const assistantUuid = randomUUID()
    const assistantMsg = makeStreamingAssistant(assistantUuid)
    const toolResultMsg = createUserMessage({
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_gemini_1',
          content: 'ok',
        },
      ],
    })

    // Simulate microtask drain flushing both the tool_use assistant block and
    // its streaming tool_result BEFORE message_delta arrives with final usage.
    await recordTranscript([assistantMsg, toolResultMsg])
    await flushSessionStorage()

    const beforeLines = readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
    const beforeAssistantIdx = beforeLines.findIndex(
      l => l.uuid === assistantUuid,
    )
    expect(beforeAssistantIdx).toBeGreaterThanOrEqual(0)
    expect(beforeLines[beforeAssistantIdx].message.usage.input_tokens).toBe(0)
    expect(beforeLines[beforeAssistantIdx].message.stop_reason).toBeNull()

    const finalUsage = {
      input_tokens: 2450,
      output_tokens: 180,
      cache_read_input_tokens: 195000,
      cache_creation_input_tokens: 0,
    }
    await patchTranscriptAssistantUsage(assistantUuid, finalUsage, 'tool_use')
    await flushSessionStorage()

    const afterLines = readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
    // Patched in place — must not append a duplicate line.
    expect(afterLines).toHaveLength(beforeLines.length)
    expect(afterLines[beforeAssistantIdx].uuid).toBe(assistantUuid)
    expect(afterLines[beforeAssistantIdx].message.usage).toEqual(finalUsage)
    expect(afterLines[beforeAssistantIdx].message.stop_reason).toBe('tool_use')
    // Trailing tool_result line must remain intact right after the patched line.
    expect(afterLines[beforeAssistantIdx + 1].uuid).toBe(toolResultMsg.uuid)
    expect(afterLines[beforeAssistantIdx + 1].message.content[0].content).toBe(
      'ok',
    )
  })

  test('patches sidechain agent transcript file when agentId is given', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const agentId = asAgentId('agent_patch_test')
    const agentPath = getAgentTranscriptPath(agentId)
    created.push(agentPath)

    const assistantUuid = randomUUID()
    const assistantMsg = makeStreamingAssistant(assistantUuid)

    await recordSidechainTranscript([assistantMsg], agentId, null)
    await flushSessionStorage()

    const finalUsage = {
      input_tokens: 1200,
      output_tokens: 90,
      cache_read_input_tokens: 40000,
      cache_creation_input_tokens: 0,
    }
    await patchTranscriptAssistantUsage(
      assistantUuid,
      finalUsage,
      'end_turn',
      agentId,
    )
    await flushSessionStorage()

    const lines = readFileSync(agentPath, 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
    expect(lines).toHaveLength(1)
    expect(lines[0].message.usage).toEqual(finalUsage)
    expect(lines[0].message.stop_reason).toBe('end_turn')
  })

  test('is a clean no-op when target uuid has not been written yet', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const path = getTranscriptPath()
    created.push(path)

    const userMsg = createUserMessage({ content: 'hello' })
    await recordTranscript([userMsg])
    await flushSessionStorage()

    const before = readFileSync(path, 'utf8')
    await patchTranscriptAssistantUsage(
      randomUUID(),
      { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0 },
      'end_turn',
    )
    await flushSessionStorage()

    expect(readFileSync(path, 'utf8')).toBe(before)
  })
})
