import { afterAll, describe, expect, test } from 'bun:test'
import { randomUUID, type UUID } from 'crypto'
import { readFileSync, rmSync, writeFileSync } from 'fs'
import {
  buildConversationChain,
  flushSessionStorage,
  getTranscriptPath,
  loadTranscriptFile,
  recordTranscript,
  removeTranscriptMessage,
  resetSessionFilePointer,
} from '../../src/utils/sessionStorage.js'
import { regenerateSessionId } from '../../src/bootstrap/state.js'
import {
  createAssistantMessage,
  createUserMessage,
} from '../../src/utils/messages.js'
import type { Message, SystemAPIErrorMessage } from '../../src/types/message.js'

const created: string[] = []

afterAll(() => {
  for (const file of created) rmSync(file, { force: true })
})

function freshPath(): string {
  regenerateSessionId()
  const path = getTranscriptPath()
  created.push(path)
  return path
}

function readLines(path: string): Array<Record<string, unknown>> {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(l => l.trim())
    .map(l => JSON.parse(l) as Record<string, unknown>)
}

function apiError(): SystemAPIErrorMessage {
  return {
    type: 'system',
    subtype: 'api_error',
    level: 'error',
    error: { message: 'Request timed out' },
    retryInMs: 1000,
    retryAttempt: 1,
    maxRetries: 5,
    timestamp: new Date().toISOString(),
    uuid: randomUUID(),
  } as SystemAPIErrorMessage
}

describe('transcript chain integrity after tombstoned stream attempts', () => {
  test('tombstone removal serializes with a queued append instead of truncating it away', async () => {
    for (let i = 0; i < 20; i++) {
      await resetSessionFilePointer()
      const path = freshPath()

      const userMsg = createUserMessage({ content: 'hello' })
      const partial = createAssistantMessage({
        content: [{ type: 'text', text: 'partial attempt' }],
      })
      await recordTranscript([userMsg, partial])
      await flushSessionStorage()

      // Same order as the REPL handlers: the tombstone removes the partial
      // while the next record (the retry error) is being recorded.
      const retryError = apiError()
      const removal = removeTranscriptMessage(partial.uuid)
      const append = recordTranscript(
        [retryError as unknown as Message],
        userMsg.uuid,
      )
      await Promise.all([removal, append])
      await flushSessionStorage()

      const raw = readFileSync(path, 'utf8')
      expect(raw.includes('\u0000')).toBe(false)
      const lines = readLines(path)
      const uuids = lines.map(l => l.uuid)
      expect(uuids).toContain(userMsg.uuid)
      expect(uuids).toContain(retryError.uuid)
      expect(uuids).not.toContain(partial.uuid)
      const errLine = lines.find(l => l.uuid === retryError.uuid)!
      expect(errLine.parentUuid).toBe(userMsg.uuid)
    }
  })

  test('loadTranscriptFile bridges a mid-file dangling parentUuid across a lost record', async () => {
    await resetSessionFilePointer()
    const path = freshPath()

    const user1 = createUserMessage({ content: 'first' })
    const assistant1 = createAssistantMessage({
      content: [{ type: 'text', text: 'reply 1' }],
    })
    const user2 = createUserMessage({ content: 'second' })
    const assistant2 = createAssistantMessage({
      content: [{ type: 'text', text: 'reply 2' }],
    })
    await recordTranscript([user1, assistant1, user2, assistant2])
    await flushSessionStorage()

    // Simulate a lost record (tombstoned/truncated/NUL-corrupted): user2's
    // parentUuid now points at a UUID absent from the file.
    const lines = readLines(path)
    const filtered = lines.filter(l => l.uuid !== assistant1.uuid)
    writeFileSync(path, filtered.map(l => JSON.stringify(l) + '\n').join(''))

    const loaded = await loadTranscriptFile(path)
    const user2Entry = loaded.messages.get(user2.uuid as UUID)!
    expect(user2Entry.parentUuid).toBe(user1.uuid)

    const chain = buildConversationChain(
      loaded.messages,
      loaded.messages.get(assistant2.uuid as UUID)!,
    ).map(m => m.uuid)
    expect(chain).toEqual([user1.uuid, user2.uuid, assistant2.uuid])
  })

  test('bridging skips interleaved sidechain entries', async () => {
    await resetSessionFilePointer()
    const path = freshPath()

    const user1 = createUserMessage({ content: 'first' })
    const assistant1 = createAssistantMessage({
      content: [{ type: 'text', text: 'reply 1' }],
    })
    const user2 = createUserMessage({ content: 'second' })
    await recordTranscript([user1, assistant1, user2])
    await flushSessionStorage()

    // Insert a sidechain entry between assistant1 and user2, then delete
    // assistant1 so user2's parentUuid dangles.
    const lines = readLines(path)
    const sidechainUuid = randomUUID()
    const sidechain = {
      type: 'user',
      uuid: sidechainUuid,
      parentUuid: assistant1.uuid,
      isSidechain: true,
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: 'sidechain note' },
    }
    const user2Idx = lines.findIndex(l => l.uuid === user2.uuid)
    lines.splice(user2Idx, 0, sidechain as unknown as Record<string, unknown>)
    const filtered = lines.filter(l => l.uuid !== assistant1.uuid)
    writeFileSync(path, filtered.map(l => JSON.stringify(l) + '\n').join(''))

    const loaded = await loadTranscriptFile(path)
    // Fallback skips the sidechain row and lands on the previous main row.
    expect(loaded.messages.get(user2.uuid as UUID)!.parentUuid).toBe(user1.uuid)
  })
})
