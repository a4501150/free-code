import { describe, expect, test } from 'bun:test'
import type { TranscriptMessage } from '../../src/types/logs.js'
import {
  createAssistantMessage,
  createUserMessage,
  getContentText,
  normalizeMessages,
  normalizeMessagesForAPI,
} from '../../src/utils/messages.js'
import { removeExtraFields } from '../../src/utils/sessionStorage.js'

describe('aborted partial assistant snapshot', () => {
  test('stays in the transcript for display but never reaches the API', () => {
    const user = createUserMessage({ content: 'write a long answer' })
    const partial = createAssistantMessage({
      content: 'halfway through the answer',
      isVirtual: true,
    })
    const nextUser = createUserMessage({ content: 'continue' })
    const messages = [user, partial, nextUser]

    const persisted = JSON.parse(
      JSON.stringify(removeExtraFields(messages as TranscriptMessage[])),
    ) as TranscriptMessage[]
    expect(persisted[1]).toMatchObject({
      type: 'assistant',
      isVirtual: true,
    })
    expect(normalizeMessages(persisted)[1]).toMatchObject({
      type: 'assistant',
      isVirtual: true,
    })

    const apiMessages = normalizeMessagesForAPI(persisted)
    expect(apiMessages.some(m => m.type === 'assistant')).toBe(false)
    const apiText = apiMessages
      .map(m => getContentText(m.message.content) ?? '')
      .join('\n')
    expect(apiText).not.toContain('halfway through the answer')
    expect(apiText).toContain('write a long answer')
    expect(apiText).toContain('continue')
  })
})
