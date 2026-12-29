import { afterAll, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { readFileSync, rmSync } from 'fs'
import type { UUID } from 'crypto'
import {
  clearSessionMetadata,
  flushSessionStorage,
  getSessionAiTitle,
  getTranscriptPath,
  isLoggableMessage,
  loadConversationTranscriptFromFile,
  mergeTranscriptMessages,
  recordTranscript,
  resetSessionFilePointer,
  restoreSessionMetadata,
  saveAiGeneratedTitle,
  snapshotSessionMetadata,
} from '../../src/utils/sessionStorage.js'
import {
  getPlanSlugCache,
  getSessionId,
  regenerateSessionId,
} from '../../src/bootstrap/state.js'
import { setPlanSlug } from '../../src/utils/plans.js'
import { createAttachmentMessage } from '../../src/utils/attachments.js'
import type { Attachment } from '../../src/utils/attachments.js'
import {
  createAssistantMessage,
  createUserMessage,
} from '../../src/utils/messages.js'
import type { Message } from '../../src/types/message.js'

process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'

const files: string[] = []

afterAll(async () => {
  delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  for (const file of files) rmSync(file, { force: true })
  await resetSessionFilePointer()
})

function handoverAttachment(
  fromSessionId: string,
  summary: string,
): Attachment {
  return {
    type: 'session_handover',
    fromSessionId: fromSessionId as UUID,
    trigger: 'auto',
    preTokens: 1000,
    summary,
    references: [{ kind: 'file', label: 'a.ts', path: '/repo/a.ts' }],
  }
}

function handoverEvent(seed: Message[]): Message {
  return {
    type: 'system',
    subtype: 'session_handover',
    uuid: randomUUID() as UUID,
    timestamp: new Date().toISOString(),
    content: 'compacted',
    level: 'info',
    isMeta: false,
    sessionId: 'b',
    fromSessionId: 'a',
    trigger: 'auto',
    seed,
  } as unknown as Message
}

describe('session handover persistence', () => {
  test('B starts from the seed while A stays untouched and resumable', async () => {
    await resetSessionFilePointer()
    regenerateSessionId()
    const oldSessionId = getSessionId()
    const aId = getTranscriptPath()
    files.push(aId)

    const aUser = createUserMessage({ content: 'A user prompt' })
    const aAssistant = createAssistantMessage({
      content: [{ type: 'text', text: 'A answer' }],
    })
    await recordTranscript([aUser, aAssistant])
    await flushSessionStorage()
    const aBytes = readFileSync(aId, 'utf8')

    // Carry metadata and plan slug across the session switch.
    restoreSessionMetadata({
      customTitle: 'Carried title',
      tag: 'carried-tag',
      agentName: 'carried-agent',
      agentColor: 'blue',
      agentSetting: 'carried-setting',
      mode: 'normal',
      cacheTtl1h: true,
      worktreeSession: null,
      prNumber: 12,
      prUrl: 'https://example.test/pr/12',
      prRepository: 'owner/repo',
    })
    const metadata = snapshotSessionMetadata()
    setPlanSlug(oldSessionId, 'carried-plan')
    const planSlug = getPlanSlugCache().get(oldSessionId)

    regenerateSessionId({ setCurrentAsParent: true })
    await resetSessionFilePointer()
    const newSessionId = getSessionId()
    const bId = getTranscriptPath()
    files.push(bId)

    clearSessionMetadata()
    restoreSessionMetadata(metadata)
    if (planSlug) setPlanSlug(newSessionId, planSlug)
    saveAiGeneratedTitle(newSessionId as UUID, 'AI carried title')

    const handover = createAttachmentMessage(
      handoverAttachment(oldSessionId, 'Carried summary'),
    ) as unknown as Message
    const envSnapshot = createAttachmentMessage({
      type: 'user_context_snapshot',
      domain: 'env',
      renderedContent: '<system-reminder>env</system-reminder>',
      entries: [{ key: 'env', value: 'darwin' }],
    } as never) as unknown as Message
    const seed = [handover, envSnapshot]
    const event = handoverEvent(seed)
    await recordTranscript([...seed, event])
    await flushSessionStorage()

    expect(snapshotSessionMetadata()).toEqual(metadata)
    expect(getPlanSlugCache().get(newSessionId)).toBe('carried-plan')
    expect(await getSessionAiTitle(newSessionId)).toBe('AI carried title')
    expect(isLoggableMessage(event)).toBe(false)
    expect(isLoggableMessage(handover)).toBe(true)

    // A's transcript bytes never changed.
    expect(readFileSync(aId, 'utf8')).toBe(aBytes)

    // B resumes the whole seed, including the handover attachment and its
    // sibling context snapshot; the control event is not persisted.
    const loaded = await loadConversationTranscriptFromFile(bId)
    expect(loaded.transcript.map(m => m.uuid)).toEqual([
      handover.uuid,
      envSnapshot.uuid,
    ])
    expect(loaded.transcript[0]!.type).toBe('attachment')
    expect(
      loaded.transcript[0]!.type === 'attachment' &&
        loaded.transcript[0]!.attachment.type === 'session_handover',
    ).toBe(true)
  })
})

describe('mergeTranscriptMessages', () => {
  test('places the disk prefix before the live suffix without duplicates', () => {
    const disk1 = createUserMessage({ content: 'disk one' })
    const disk2 = createAssistantMessage({
      content: [{ type: 'text', text: 'disk two' }],
    })
    const live1 = createAssistantMessage({
      content: [{ type: 'text', text: 'disk two' }],
    })
    live1.uuid = disk2.uuid
    const live2 = createUserMessage({ content: 'live tail' })

    expect(
      mergeTranscriptMessages([disk1, disk2], [live1, live2]).map(m => m.uuid),
    ).toEqual([disk1.uuid, disk2.uuid, live2.uuid])
  })

  test('falls back cleanly when disk or live is absent', () => {
    const live = createUserMessage({ content: 'live' })
    expect(mergeTranscriptMessages(null, [live]).map(m => m.uuid)).toEqual([
      live.uuid,
    ])
    expect(mergeTranscriptMessages(undefined, [])).toEqual([])
  })
})
