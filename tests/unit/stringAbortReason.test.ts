import { describe, expect, test } from 'bun:test'
import { handleFetchError } from '../../src/services/api/adapters/native-fetch-helpers.js'
import { DomainUserAbortError } from '../../src/services/api/domain-errors.js'
import { withRetry } from '../../src/services/api/withRetry.js'
import { agentToolInterruptReason } from '../../src/tools/AgentTool/agentPark.js'

describe('string abort reasons (subagent drill-down Escape)', () => {
  test('handleFetchError maps a raw string abort rejection to DomainUserAbortError', () => {
    const controller = new AbortController()
    const reason = agentToolInterruptReason('a1234567890abcdef')
    controller.abort(reason)

    expect(() =>
      handleFetchError(
        reason,
        controller.signal,
        'openai-chat-completions',
        () => ({
          kind: 'transport',
          message: 'should not normalize user abort',
          providerType: 'openai-chat-completions',
          raw: reason,
        }),
      ),
    ).toThrow(DomainUserAbortError)
  })

  test('withRetry immediately rethrows DomainUserAbortError when signal aborts with a string reason', async () => {
    const controller = new AbortController()
    const reason = agentToolInterruptReason('a1234567890abcdef')
    let attempts = 0

    const gen = withRetry(
      async () => {
        attempts++
        controller.abort(reason)
        // Bun fetch() rejects with the raw string abort reason, not an Error.
        throw reason
      },
      {
        model: 'test:model',
        signal: controller.signal,
        maxRetries: 3,
      },
    )

    await expect(gen.next()).rejects.toBeInstanceOf(DomainUserAbortError)
    expect(attempts).toBe(1)
  })
})
