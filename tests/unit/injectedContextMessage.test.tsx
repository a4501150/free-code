import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { InjectedContextMessage } from '../../src/components/messages/InjectedContextMessage.js'
import {
  AttachmentMessage,
  getSystemReminderRowLabel,
} from '../../src/components/messages/AttachmentMessage.js'
import { renderToAnsiString } from '../../src/utils/staticRender.js'
import type { Attachment } from '../../src/utils/attachments.js'

const BODY = `Plan mode is active. You cannot make any edits.
Present your plan with ExitPlanMode.
<task-id>abc</task-id>`

describe('InjectedContextMessage', () => {
  test('collapsed shows the label and line count, not the body', async () => {
    const rendered = await renderToAnsiString(
      <InjectedContextMessage
        addMargin={false}
        label="System reminder · plan_mode"
        content={BODY}
        verbose={false}
      />,
    )

    expect(rendered).toContain('System reminder · plan_mode')
    expect(rendered).toContain('(3 lines)')
    expect(rendered).not.toContain('ExitPlanMode')
    // Not the ⎿ tool-result glyph: these rows often have no parent line at
    // all, so a disclosure triangle is used instead.
    expect(rendered).toContain('▸')
    expect(rendered).not.toContain('⎿')
  })

  test('expanded shows the body verbatim, nested XML included', async () => {
    const rendered = await renderToAnsiString(
      <InjectedContextMessage
        addMargin={false}
        label="System reminder"
        content={BODY}
        verbose={true}
      />,
    )

    expect(rendered).toContain('ExitPlanMode')
    expect(rendered).toContain('▾')
    // Rendered as plain text, so notification metadata survives rather than
    // being interpreted as markup.
    expect(rendered).toContain('<task-id>abc</task-id>')
  })

  test('a single-line body is not pluralized', async () => {
    const rendered = await renderToAnsiString(
      <InjectedContextMessage
        addMargin={false}
        label="User context"
        content="just one line"
        verbose={false}
      />,
    )

    expect(rendered).toContain('(1 line)')
    expect(rendered).not.toContain('(1 lines)')
  })

  test('renders nothing when the body is blank', async () => {
    const rendered = await renderToAnsiString(
      <InjectedContextMessage
        addMargin={false}
        label="System reminder"
        content={'   \n  '}
        verbose={true}
      />,
    )

    expect(rendered.trim()).toBe('')
  })
})

describe('getSystemReminderRowLabel', () => {
  test('domain-tagged user_context_snapshot carriers differ per domain', () => {
    const label = (domain: string) =>
      getSystemReminderRowLabel({
        type: 'user_context_snapshot',
        domain,
        renderedContent: 'x',
        entries: [],
      } as unknown as Attachment)
    expect(label('memories')).toBe(
      'System reminder · user_context_snapshot (memories)',
    )
    expect(label('system')).toBe(
      'System reminder · user_context_snapshot (system)',
    )
    expect(label('env')).toBe('System reminder · user_context_snapshot (env)')
    // Pre-domain legacy snapshot (old transcript): bare type.
    expect(
      getSystemReminderRowLabel({
        type: 'user_context_snapshot',
        renderedContent: 'x',
        entries: [],
      } as unknown as Attachment),
    ).toBe('System reminder · user_context_snapshot')
    // Other carriers keep the plain label.
    expect(
      getSystemReminderRowLabel({ type: 'session_guidance', text: 'g' }),
    ).toBe('System reminder · session_guidance')
  })

  test('compacted-session and file-backed reminders carry their reference', () => {
    expect(
      getSystemReminderRowLabel({
        type: 'session_handover',
        fromSessionId: 'abc',
        summary: 's',
      } as unknown as Attachment),
    ).toBe('System reminder · compacted from session abc')
    expect(
      getSystemReminderRowLabel({
        type: 'file',
        displayPath: 'src/app.ts',
      } as unknown as Attachment),
    ).toBe('System reminder · file src/app.ts')
    expect(
      getSystemReminderRowLabel({
        type: 'compact_file_reference',
        displayPath: 'src/big.ts',
      } as unknown as Attachment),
    ).toBe('System reminder · compact_file_reference src/big.ts')
    expect(
      getSystemReminderRowLabel({
        type: 'nested_memory',
        displayPath: 'AGENTS.md',
      } as unknown as Attachment),
    ).toBe('System reminder · nested_memory AGENTS.md')
  })
})

describe('AttachmentMessage reminder-only rows', () => {
  test('session_handover renders as one System reminder row, not a bullet', async () => {
    const attachment = {
      type: 'session_handover',
      fromSessionId: '1c9d9970',
      trigger: 'auto',
      preTokens: 42,
      summary: 'Compacted summary.',
    } as unknown as Attachment
    const rendered = await renderToAnsiString(
      <AttachmentMessage
        addMargin={false}
        attachment={attachment}
        verbose={false}
        showInjectedContext={true}
      />,
    )
    expect(rendered).toContain(
      'System reminder · compacted from session 1c9d9970',
    )
    expect(rendered).not.toContain('● compacted')
  })

  test('plan_file_reference drops the duplicate summary line', async () => {
    const attachment = {
      type: 'plan_file_reference',
      planFilePath: '/tmp/example-plan.md',
      planContent: '# Plan\nbody',
    } as unknown as Attachment
    const rendered = await renderToAnsiString(
      <AttachmentMessage
        addMargin={false}
        attachment={attachment}
        verbose={false}
        showInjectedContext={true}
      />,
    )
    expect(rendered).toContain('System reminder · plan_file_reference')
    expect(rendered).not.toContain('Plan file referenced')
  })

  test('invoked_skills drops the duplicate summary line', async () => {
    const attachment = {
      type: 'invoked_skills',
      skills: [
        {
          name: 'simplify',
          path: '/skills/simplify/SKILL.md',
          content: '# simplify',
        },
      ],
    } as unknown as Attachment
    const rendered = await renderToAnsiString(
      <AttachmentMessage
        addMargin={false}
        attachment={attachment}
        verbose={false}
        showInjectedContext={true}
      />,
    )
    expect(rendered).toContain('System reminder · invoked_skills')
    expect(rendered).not.toContain('Skills restored')
  })
})
