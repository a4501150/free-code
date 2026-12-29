import { describe, expect, test } from 'bun:test'
import { randomUUID, type UUID } from 'crypto'
import { toWireItems } from '../../src/session/toWire.js'
import { toWireSnapshot } from '../../src/webui/protocol/transcriptWire.js'
import { createAttachmentMessage } from '../../src/utils/attachments.js'
import type { SessionHandoverAttachment } from '../../src/utils/attachments.js'
import { deserializeMessagesWithInterruptDetection } from '../../src/utils/conversationRecovery.js'
import {
  formatSessionHandoverBody,
  getAttachmentSystemReminderBodies,
  normalizeAttachmentForAPI,
} from '../../src/utils/messages.js'
import type { Message } from '../../src/types/message.js'

function handoverAttachment(
  overrides: Partial<SessionHandoverAttachment> = {},
): SessionHandoverAttachment {
  return {
    type: 'session_handover',
    fromSessionId: randomUUID() as UUID,
    trigger: 'auto',
    preTokens: 42_000,
    summary: 'Summary of the previous session.',
    references: [
      { kind: 'file', label: 'src/app.ts', path: '/repo/src/app.ts' },
      { kind: 'plan', label: 'plan.md' },
    ],
    ...overrides,
  }
}

function handoverMessage(
  overrides: Partial<SessionHandoverAttachment> = {},
): Message {
  return createAttachmentMessage(
    handoverAttachment(overrides),
  ) as unknown as Message
}

describe('session_handover attachment', () => {
  test('formats the summary with referenced items', () => {
    const attachment = handoverAttachment()
    expect(formatSessionHandoverBody(attachment)).toBe(
      [
        'Summary of the previous session.',
        '',
        'Referenced items:',
        '- file: src/app.ts (/repo/src/app.ts)',
        '- plan: plan.md',
      ].join('\n'),
    )
  })

  test('normalizes to one typed system-reminder carrying the summary', () => {
    const attachment = handoverAttachment()
    const normalized = normalizeAttachmentForAPI(attachment)
    expect(normalized).toHaveLength(1)
    expect(normalized[0]!.isMeta).toBe(true)
    const content = normalized[0]!.message.content
    const text =
      typeof content === 'string'
        ? content
        : content
            .map(block => (block.type === 'text' ? block.text : ''))
            .join('')
    expect(text).toBe(
      '<system-reminder type="session_handover">\nSummary of the previous session.\n</system-reminder>',
    )
  })

  test('exposes the full handover body as the reminder', () => {
    const attachment = handoverAttachment()
    expect(getAttachmentSystemReminderBodies(attachment)).toEqual([
      formatSessionHandoverBody(attachment),
    ])
  })

  test('includes hook display text in the formatted handover body', () => {
    const attachment = handoverAttachment({ userDisplayMessage: 'hook note' })
    expect(formatSessionHandoverBody(attachment)).toContain('hook note')
  })

  test('projects into the canonical wire item with display and reminder', () => {
    const attachment = handoverAttachment()
    const message = createAttachmentMessage(attachment) as unknown as Message
    const items = toWireItems([message])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'attachment',
      isMeta: true,
      attachment: {
        type: 'session_handover',
        display: `compacted from session ${attachment.fromSessionId}`,
        reminder: formatSessionHandoverBody(attachment),
        data: {
          fromSessionId: attachment.fromSessionId,
          trigger: 'auto',
          preTokens: 42_000,
        },
      },
    })
  })

  test('the v1 webui adapter keeps the same handover payload', () => {
    const attachment = handoverAttachment({ trigger: 'manual' })
    const message = createAttachmentMessage(attachment) as unknown as Message
    const snapshot = toWireSnapshot([message])
    expect(snapshot.items).toHaveLength(1)
    expect(snapshot.items[0]).toMatchObject({
      kind: 'attachment',
      attachment: {
        type: 'session_handover',
        display: `compacted from session ${attachment.fromSessionId}`,
        reminder: formatSessionHandoverBody(attachment),
      },
    })
  })

  test('the in-process handover event is not projected to either wire', () => {
    const event = {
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
      seed: [handoverMessage()],
    } as unknown as Message
    expect(toWireItems([event])).toEqual([])
    expect(toWireSnapshot([event]).items).toEqual([])
  })

  test('a trailing handover seed resumes as a fresh conversation, not an interrupted turn', () => {
    const seed = [
      handoverMessage(),
      createAttachmentMessage({
        type: 'user_context_snapshot',
        domain: 'env',
        renderedContent: '<system-reminder>env</system-reminder>',
        entries: [{ key: 'env', value: 'darwin' }],
      } as never) as unknown as Message,
    ]
    const result = deserializeMessagesWithInterruptDetection(seed)
    expect(result.turnInterruptionState.kind).toBe('none')
  })
})
