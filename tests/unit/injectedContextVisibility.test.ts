import { describe, expect, test } from 'bun:test'
import {
  formatUserContextMessageContent,
  insertUserContextFromSnapshot,
  mergeUserContextRowAtAnchor,
  prependUserContext,
} from '../../src/utils/contextInjection.js'
import {
  createUserMessage,
  extractSystemReminderBody,
  getAttachmentSystemReminderBodies,
  isSystemReminderText,
  isTaskNotificationText,
  normalizeMessages,
  shouldShowUserMessage,
  systemReminderType,
  wrapInSystemReminder,
} from '../../src/utils/messages.js'
import {
  isInjectedContextContinuation,
  rendersNoSummaryLine,
  shouldHideAttachmentInUI,
} from '../../src/components/messages/attachmentVisibility.js'
import type { Attachment } from '../../src/utils/attachments.js'
import type { Message, NormalizedMessage } from '../../src/types/message.js'

function normalizedUser(
  content: string,
  opts: { isMeta?: boolean } = {},
): NormalizedMessage {
  const msg = createUserMessage({ content, isMeta: opts.isMeta })
  return normalizeMessages([msg])[0]!
}

function attachmentMessage(attachment: Attachment): NormalizedMessage {
  return {
    type: 'attachment',
    uuid: '00000000-0000-4000-8000-0000000000aa',
    timestamp: new Date().toISOString(),
    attachment,
  } as NormalizedMessage
}

// The request-path builders return early under NODE_ENV=test; flip it for
// assertions on the request-side message shape.
function withRequestPathEnv(fn: () => void): void {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'development'
  try {
    fn()
  } finally {
    process.env.NODE_ENV = previous
  }
}

function isContextRow(m: Message | undefined): boolean {
  return m !== undefined && m.type === 'user' && m.isUserContext === true
}

describe('tag detection', () => {
  test('matches only at the start of the text', () => {
    expect(
      isSystemReminderText('<system-reminder>\nhi\n</system-reminder>'),
    ).toBe(true)
    expect(
      isTaskNotificationText('<task-notification>\n</task-notification>'),
    ).toBe(true)
    // A prompt that merely discusses the tag must stay a prompt, or the
    // synthetic renderer swallows what the user typed.
    expect(
      isSystemReminderText('why does <system-reminder> show up in my logs?'),
    ).toBe(false)
  })

  test('the typed envelope carries its kind on the opening tag', () => {
    expect(
      isTaskNotificationText(
        '<system-reminder type="task_notification">\n<status>killed</status>\n</system-reminder>',
      ),
    ).toBe(true)
    expect(
      isTaskNotificationText(
        '<system-reminder type="session_guidance">\n- bullet\n</system-reminder>',
      ),
    ).toBe(false)
  })

  test('systemReminderType reads the kind off the opening tag', () => {
    expect(
      systemReminderType('<system-reminder type="git_instructions">x'),
    ).toBe('git_instructions')
    expect(systemReminderType('<system-reminder>\nuntyped\n')).toBeNull()
    expect(systemReminderType('plain text')).toBeNull()
  })

  test('extracts and trims the body, rejecting an empty one', () => {
    expect(extractSystemReminderBody(wrapInSystemReminder('  body  '))).toBe(
      'body',
    )
    expect(extractSystemReminderBody(wrapInSystemReminder('   '))).toBeNull()
    expect(extractSystemReminderBody('plain prompt')).toBeNull()
  })
})

describe('shouldShowUserMessage', () => {
  test('reveals a meta reminder only when injected context is on', () => {
    const msg = normalizedUser(wrapInSystemReminder('auto mode active'), {
      isMeta: true,
    })
    expect(shouldShowUserMessage(msg, false, true)).toBe(true)
    expect(shouldShowUserMessage(msg, false, false)).toBe(false)
  })

  test('reveals a meta task notification when injected context is on', () => {
    const msg = normalizedUser(
      '<task-notification>\n<summary>done</summary>\n</task-notification>',
      { isMeta: true },
    )
    expect(shouldShowUserMessage(msg, false, true)).toBe(true)
    expect(shouldShowUserMessage(msg, false, false)).toBe(false)
  })

  test('unrelated meta messages stay hidden either way', () => {
    const msg = normalizedUser('<tick>1</tick>', { isMeta: true })
    expect(shouldShowUserMessage(msg, false, true)).toBe(false)
    expect(shouldShowUserMessage(msg, false, false)).toBe(false)
  })

  test('non-meta messages are unaffected', () => {
    const msg = normalizedUser('hello')
    expect(shouldShowUserMessage(msg, false, true)).toBe(true)
    expect(shouldShowUserMessage(msg, false, false)).toBe(true)
  })
})

describe('attachment reminder eligibility', () => {
  test('a reminder-bearing attachment is kept when injected context is on', () => {
    const msg = attachmentMessage({
      type: 'date_change',
      previousDate: '2026-08-04',
      currentDate: '2026-08-05',
    } as Attachment)

    expect(getAttachmentSystemReminderBodies(msg.attachment).length).toBe(1)
    expect(shouldHideAttachmentInUI(msg, true)).toBe(false)
    // Off, it keeps the pre-existing CC-724 behavior.
    expect(shouldHideAttachmentInUI(msg, false)).toBe(true)
  })

  test('an attachment with no reminder text stays hidden both ways', () => {
    const msg = attachmentMessage({
      type: 'command_permissions',
      allowedTools: [],
    } as unknown as Attachment)

    expect(getAttachmentSystemReminderBodies(msg.attachment)).toEqual([])
    expect(shouldHideAttachmentInUI(msg, true)).toBe(true)
    expect(shouldHideAttachmentInUI(msg, false)).toBe(true)
  })

  test('a non-attachment message is never dropped by this predicate', () => {
    const msg = normalizedUser('hello')
    expect(shouldHideAttachmentInUI(msg, true)).toBe(false)
    expect(shouldHideAttachmentInUI(msg, false)).toBe(false)
  })

  test('an attachment whose only content is conditional renders no summary line', () => {
    // AttachmentMessageContent returns null for both of these at session
    // start, so their reminder row is the attachment's only row and owns the
    // blank line above it.
    expect(
      rendersNoSummaryLine({
        type: 'agent_listing_delta',
        isInitial: true,
        addedTypes: [],
      } as unknown as Attachment),
    ).toBe(true)
    expect(
      rendersNoSummaryLine({
        type: 'agent_listing_delta',
        isInitial: false,
        addedTypes: ['explore'],
      } as unknown as Attachment),
    ).toBe(false)
    expect(
      rendersNoSummaryLine({
        type: 'skill_listing',
        isInitial: true,
        skillCount: 3,
      } as unknown as Attachment),
    ).toBe(true)
    expect(
      rendersNoSummaryLine({
        type: 'skill_listing',
        isInitial: false,
        skillCount: 3,
      } as unknown as Attachment),
    ).toBe(false)
  })
})

describe('plan mode design instructions', () => {
  function getPlanModeReminder(planAgentEnabled?: boolean): string {
    return getAttachmentSystemReminderBodies({
      type: 'plan_mode',
      reminderType: 'full',
      planFilePath: '/plans/example.md',
      planExists: false,
      renderContext: {
        agentCount: 1,
        exploreAgentCount: 1,
        interviewPhase: false,
        planAgentEnabled,
        readOnlyToolNames: 'FileRead',
      },
    })[0]!
  }

  test('requests a Plan agent when the built-in agent is enabled', () => {
    expect(getPlanModeReminder(true)).toContain('Launch Plan agent(s)')
  })

  test('keeps design in the main model when the Plan agent is disabled', () => {
    const reminder = getPlanModeReminder(false)

    expect(reminder).toContain('Design the implementation approach yourself')
    expect(reminder).not.toContain('Launch Plan agent(s)')
  })

  test('treats an older context without the availability flag as disabled', () => {
    expect(getPlanModeReminder()).not.toContain('Launch Plan agent(s)')
  })
})

describe('injected-context row spacing', () => {
  const reminderRow = () =>
    normalizedUser(wrapInSystemReminder('auto mode active'), { isMeta: true })

  test('a run of reminder rows packs together', () => {
    expect(
      isInjectedContextContinuation(reminderRow(), reminderRow(), true),
    ).toBe(true)
  })

  test('the first row of a run keeps its blank line', () => {
    expect(
      isInjectedContextContinuation(
        reminderRow(),
        normalizedUser('hello'),
        true,
      ),
    ).toBe(false)
    expect(isInjectedContextContinuation(reminderRow(), undefined, true)).toBe(
      false,
    )
  })

  test('an ordinary prompt after a reminder keeps its blank line', () => {
    expect(
      isInjectedContextContinuation(
        normalizedUser('hello'),
        reminderRow(),
        true,
      ),
    ).toBe(false)
  })

  test('nothing packs when the rows are not shown', () => {
    expect(
      isInjectedContextContinuation(reminderRow(), reminderRow(), false),
    ).toBe(false)
  })
})

describe('request-only user context', () => {
  const context = {
    'CLAUDE.md': 'line one\nline two',
    currentDate: "Today's date is 2026-08-05.",
  }

  // The persisted snapshot's renderedContent and the request message both
  // come from this formatter; the transcript row renders the snapshot, so a
  // divergence would make it show something other than what was sent.
  test('the display text is byte-identical to what the request sends', () => {
    withRequestPathEnv(() => {
      const sent = prependUserContext([], context)
      expect(sent).toHaveLength(1)
      const sentContent = sent[0]!
      expect(sentContent.type).toBe('user')
      const text =
        sentContent.type === 'user' &&
        typeof sentContent.message.content === 'string'
          ? sentContent.message.content
          : null

      expect(text).toBe(formatUserContextMessageContent(context))
    })
  })

  test('empty context produces no row and no request message', () => {
    expect(formatUserContextMessageContent({})).toBeNull()
  })

  // The insert anchors on the first real user message so the session-context
  // attachment group (hoisted ahead of that message) reads first and the
  // context facts follow it. reorderAttachmentsForAPI keeps that order.
  test('the context insert lands after the context group, before the user message', () => {
    withRequestPathEnv(() => {
      const groupRow = attachmentMessage({
        type: 'session_guidance',
        text: 'g',
      })
      const trailingRow = attachmentMessage({
        type: 'mentioned_file',
        path: '/p/x.ts',
      } as Attachment)
      const userMsg = createUserMessage({ content: 'hi' })
      const sent = insertUserContextFromSnapshot(
        [groupRow, userMsg, trailingRow] as Message[],
        formatUserContextMessageContent(context)!,
      )
      expect(sent[0]).toBe(groupRow)
      expect(isContextRow(sent[1])).toBe(true)
      expect(sent[2]).toBe(userMsg)
      expect(sent[3]).toBe(trailingRow)
    })
  })

  test('isMeta user rows never anchor the insert', () => {
    withRequestPathEnv(() => {
      const metaRow = createUserMessage({
        content: 'image metadata',
        isMeta: true,
      })
      const userMsg = createUserMessage({ content: 'hi' })
      const sent = insertUserContextFromSnapshot(
        [metaRow, userMsg] as Message[],
        formatUserContextMessageContent(context)!,
      )
      expect(sent[0]).toBe(metaRow)
      expect(isContextRow(sent[1])).toBe(true)
      expect(sent[2]).toBe(userMsg)
    })
  })

  test('no real user message falls back to the front', () => {
    withRequestPathEnv(() => {
      const groupRow = attachmentMessage({
        type: 'session_guidance',
        text: 'g',
      })
      const sent = insertUserContextFromSnapshot(
        [groupRow] as Message[],
        formatUserContextMessageContent(context)!,
      )
      expect(isContextRow(sent[0])).toBe(true)
      expect(sent[1]).toBe(groupRow)
    })
  })

  // The persisted snapshot rows must land at the same anchor the request-side
  // insert uses, so the transcript shows the facts where the model reads them.
  test('a fresh snapshot row merges above the first user message', () => {
    const groupRow = attachmentMessage({
      type: 'session_guidance',
      text: 'g',
    })
    const userMsg = createUserMessage({ content: 'hi' })
    const snapshotRow = attachmentMessage({
      type: 'user_context_snapshot',
      domain: 'memories',
      renderedContent: formatUserContextMessageContent(context),
      entries: [],
    } as unknown as Attachment)
    const merged = mergeUserContextRowAtAnchor(
      [groupRow, userMsg] as Message[],
      snapshotRow as unknown as Message,
    )
    expect(merged[0]).toBe(groupRow)
    expect(merged[1]).toBe(snapshotRow)
    expect(merged[2]).toBe(userMsg)
  })

  test('snapshot rows stack in domain order, still above the user message', () => {
    const userMsg = createUserMessage({ content: 'hi' })
    const first = attachmentMessage({
      type: 'user_context_snapshot',
      domain: 'memories',
      renderedContent: 'a',
      entries: [],
    } as unknown as Attachment)
    const second = attachmentMessage({
      type: 'user_context_snapshot',
      domain: 'system',
      renderedContent: 'b',
      entries: [],
    } as unknown as Attachment)
    const once = mergeUserContextRowAtAnchor(
      [userMsg] as Message[],
      first as unknown as Message,
    )
    const twice = mergeUserContextRowAtAnchor(
      once,
      second as unknown as Message,
    )
    expect(twice.slice(0, 3)).toEqual([first, second, userMsg])
  })

  test('with no user message yet the merge falls back to appending', () => {
    const groupRow = attachmentMessage({
      type: 'session_guidance',
      text: 'g',
    })
    const snapshotRow = attachmentMessage({
      type: 'user_context_snapshot',
      domain: 'env',
      renderedContent: 'e',
      entries: [],
    } as unknown as Attachment)
    const merged = mergeUserContextRowAtAnchor(
      [groupRow] as Message[],
      snapshotRow as unknown as Message,
    )
    expect(merged[0]).toBe(groupRow)
    expect(merged[1]).toBe(snapshotRow)
  })

  test('a persisted snapshot renders as a reminder row of its own', () => {
    // The attachment is the display row: labelled
    // 'System reminder · user_context_snapshot (memories)' by
    // AttachmentMessage, shown only with injected context on.
    const snapshot = attachmentMessage({
      type: 'user_context_snapshot',
      domain: 'memories',
      renderedContent: formatUserContextMessageContent(context),
      entries: [],
    } as unknown as Attachment)
    expect(getAttachmentSystemReminderBodies(snapshot.attachment)).toEqual([
      extractSystemReminderBody(formatUserContextMessageContent(context)!),
    ])
    expect(shouldHideAttachmentInUI(snapshot, true)).toBe(false)
    expect(shouldHideAttachmentInUI(snapshot, false)).toBe(true)
  })

  test('the formatter output is a system reminder, so it renders as one', () => {
    const text = formatUserContextMessageContent(context)!
    expect(isSystemReminderText(text)).toBe(true)
    expect(extractSystemReminderBody(text)).toContain('line two')
  })
})
