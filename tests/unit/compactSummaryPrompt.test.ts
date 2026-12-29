import { describe, expect, test } from 'bun:test'
import {
  formatCompactSummary,
  getCompactUserSummaryMessage,
} from '../../src/services/compact/prompt.js'

describe('compact summary prompt', () => {
  test('strips analysis and formats summary tags', () => {
    expect(
      formatCompactSummary(
        '<analysis>draft</analysis>\n<summary>\nGoal: ship it\n</summary>',
      ),
    ).toBe('Summary:\nGoal: ship it')
  })

  test('drops an unclosed analysis block from a truncated response', () => {
    expect(formatCompactSummary('<analysis>truncated draft')).toBe('')
  })

  test('salvages an unclosed summary block', () => {
    expect(formatCompactSummary('<summary>Goal: ship it')).toBe(
      'Summary:\nGoal: ship it',
    )
  })

  test('keeps plain summary text without XML tags', () => {
    expect(formatCompactSummary('Goal: ship it')).toBe('Goal: ship it')
  })

  test('auto-compact adds the continue instruction; manual does not', () => {
    const auto = getCompactUserSummaryMessage(
      '<summary>Goal: ship it</summary>',
      true,
      '/tmp/a.jsonl',
    )
    expect(auto).toContain(
      'This session is being continued from a previous conversation',
    )
    expect(auto).toContain('Summary:\nGoal: ship it')
    expect(auto).toContain('read the full transcript at: /tmp/a.jsonl')
    expect(auto).toContain(
      'Continue the conversation from where it left off without asking the user any further questions.',
    )

    const manual = getCompactUserSummaryMessage(
      '<summary>Goal: ship it</summary>',
      false,
      '/tmp/a.jsonl',
    )
    expect(manual).toContain(
      'This session is being continued from a previous conversation',
    )
    expect(manual).toContain('Summary:\nGoal: ship it')
    expect(manual).not.toContain(
      'Continue the conversation from where it left off',
    )
  })
})
