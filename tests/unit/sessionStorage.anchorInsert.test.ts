import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync, rmSync } from 'fs'
import {
  buildConversationChain,
  flushSessionStorage,
  getTranscriptPath,
  loadTranscriptFile,
  recordTranscript,
  resetSessionFilePointer,
} from '../../src/utils/sessionStorage.js'
import { regenerateSessionId } from '../../src/bootstrap/state.js'
import {
  createAssistantMessage,
  createCompactBoundaryMessage,
  createUserMessage,
} from '../../src/utils/messages.js'
import { createAttachmentMessage } from '../../src/utils/attachments.js'
import type { Attachment } from '../../src/utils/attachments.js'
import type { TranscriptMessage } from '../../src/types/logs.js'
import type { Message } from '../../src/types/message.js'

process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'

const files: string[] = []

afterAll(async () => {
  delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  for (const file of files) rmSync(file, { force: true })
  await resetSessionFilePointer()
})

function user(text: string): Message {
  return createUserMessage({ content: text })
}

function assistant(text: string): Message {
  return createAssistantMessage({ content: [{ type: 'text', text }] })
}

function snapshot(): Message {
  return createAttachmentMessage({
    type: 'user_context_snapshot',
    domain: 'env',
    renderedContent: '<system-reminder>env</system-reminder>',
    entries: [{ key: 'env', value: 'darwin' }],
  } as Attachment) as Message
}

async function chainFrom(file: string, leafUuid: string): Promise<string[]> {
  const { messages } = await loadTranscriptFile(file)
  const leaf = messages.get(leafUuid as TranscriptMessage['uuid'])
  expect(leaf).toBeDefined()
  return buildConversationChain(messages, leaf!).map(m => m.uuid)
}

function persisted(file: string): Array<Record<string, unknown>> {
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l) as Record<string, unknown>)
    .filter(
      l =>
        l.type === 'user' ||
        l.type === 'assistant' ||
        l.type === 'attachment' ||
        l.type === 'system',
    )
}

describe('recordTranscript chain integrity on mid-array inserts', () => {
  test('a row inserted ahead of the tail chains from the tail, not the insert predecessor', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const file = getTranscriptPath()
    files.push(file)

    const m1 = user('first')
    const m2 = assistant('reply')
    const m3 = user('follow-up')
    await recordTranscript([m1, m2, m3])
    await flushSessionStorage()

    // A fresh user_context_snapshot is merged at the context anchor (after
    // m1, ahead of already-persisted m2/m3) and a new turn arrives at the tail.
    const snap = snapshot()
    const m4 = user('next')
    await recordTranscript([m1, snap, m2, m3, m4])
    await flushSessionStorage()

    const entries = persisted(file)
    const snapEntry = entries.find(e => e.uuid === snap.uuid)
    expect(snapEntry?.parentUuid).toBe(m3.uuid)
    expect(await chainFrom(file, m4.uuid)).toEqual([
      m1.uuid,
      m2.uuid,
      m3.uuid,
      snap.uuid,
      m4.uuid,
    ])
  })

  test('anchor insert with no new tail messages still keeps the chain whole', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const file = getTranscriptPath()
    files.push(file)

    const m1 = user('first')
    const m2 = assistant('reply')
    const m3 = user('follow-up')
    await recordTranscript([m1, m2, m3])
    await flushSessionStorage()

    const snap = snapshot()
    await recordTranscript([m1, snap, m2, m3])
    await flushSessionStorage()

    const entries = persisted(file)
    expect(entries.find(e => e.uuid === snap.uuid)?.parentUuid).toBe(m3.uuid)
    // The attachment is a child of m3, so the latest user/assistant leaf (m3)
    // still resolves to the whole pre-insert chain instead of forking.
    expect(await chainFrom(file, m3.uuid)).toEqual([m1.uuid, m2.uuid, m3.uuid])
  })

  test('a new compact boundary still re-roots with its prefix as logical parent', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const file = getTranscriptPath()
    files.push(file)

    const m1 = user('first')
    const m2 = assistant('reply')
    await recordTranscript([m1, m2])
    await flushSessionStorage()

    const boundary = createCompactBoundaryMessage('manual', 100, m2.uuid)
    const summary = user('summary')
    const after = assistant('after compact')
    await recordTranscript([m1, m2, boundary, summary, after])
    await flushSessionStorage()

    const entries = persisted(file)
    const boundaryEntry = entries.find(e => e.uuid === boundary.uuid)
    expect(boundaryEntry?.parentUuid).toBeNull()
    expect(boundaryEntry?.logicalParentUuid).toBe(m2.uuid)
    expect(entries.find(e => e.uuid === summary.uuid)?.parentUuid).toBe(
      boundary.uuid,
    )
    expect(await chainFrom(file, after.uuid)).toEqual([
      boundary.uuid,
      summary.uuid,
      after.uuid,
    ])
  })
})
