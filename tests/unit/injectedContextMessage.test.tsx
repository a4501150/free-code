import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { InjectedContextMessage } from '../../src/components/messages/InjectedContextMessage.js'
import { getSystemReminderRowLabel } from '../../src/components/messages/AttachmentMessage.js'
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
})
