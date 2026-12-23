import { describe, expect, test } from 'bun:test'
import stripAnsi from 'strip-ansi'
import { applyMarkdown } from '../../src/utils/markdown.js'

function render(content: string): string {
  return stripAnsi(applyMarkdown(content, 'dark', null))
}

// The AskUserQuestion preview renderer runs applyMarkdown; XML-ish tag blocks
// used to hit the 'html' token case and return '', leaving the preview box
// empty. The terminal has no HTML renderer — the raw source is the
// degradation.
describe('html token rendering', () => {
  test('an XML-ish tag block renders as raw source, not nothing', () => {
    const out = render(
      '<system-reminder type="session_guidance">\n  - use AskUserQuestion if a denial is unclear\n</system-reminder>',
    )
    expect(out).toContain('<system-reminder type="session_guidance">')
    expect(out).toContain('</system-reminder>')
    expect(out).toContain('use AskUserQuestion')
  })

  test('prose around a tag block is intact', () => {
    const out = render('before\n\n<b>bold</b>\n\nafter')
    expect(out).toContain('before')
    expect(out).toContain('<b>bold</b>')
    expect(out).toContain('after')
  })
})
