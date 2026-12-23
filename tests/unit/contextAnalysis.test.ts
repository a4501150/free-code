import { describe, expect, test } from 'bun:test'

import { analyzeContext } from '../../src/utils/contextAnalysis.js'
import { createUserMessage } from '../../src/utils/messages.js'

describe('analyzeContext', () => {
  test('counts plain string user content', () => {
    const message = createUserMessage({ content: 'hello world' })
    const stats = analyzeContext([message])

    expect(stats.total).toBeGreaterThan(0)
    expect(stats.humanMessages).toBe(stats.total)
    expect(stats.assistantMessages).toBe(0)
  })

  test('counts plain string local-command output', () => {
    const message = createUserMessage({
      content: '<local-command-stdout>hi</local-command-stdout>',
    })
    const stats = analyzeContext([message])

    expect(stats.localCommandOutputs).toBe(stats.total)
    expect(stats.humanMessages).toBe(0)
  })
})
