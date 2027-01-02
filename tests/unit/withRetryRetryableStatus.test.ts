import { describe, expect, test } from 'bun:test'
import { DomainTransportError } from '../../src/services/api/domain-errors.js'
import {
  CannotRetryError,
  withRetry,
} from '../../src/services/api/withRetry.js'
import { fromHttpStatus } from '../../src/utils/normalizedError.js'

function makeHttpError(
  status: number,
  headers?: Record<string, string>,
): DomainTransportError {
  return new DomainTransportError({
    normalized: fromHttpStatus(status, `HTTP ${status}`, 'anthropic'),
    status,
    headers,
  })
}

async function attemptsFor(
  error: DomainTransportError,
  maxRetries = 1,
): Promise<{ attempts: number; thrown: unknown }> {
  let attempts = 0
  const gen = withRetry(
    async () => {
      attempts++
      throw error
    },
    {
      maxRetries,
      model: 'test:model',
      thinkingConfig: { type: 'disabled' },
      querySource: 'sdk',
    },
  )
  try {
    while (!(await gen.next()).done) {}
  } catch (thrown) {
    return { attempts, thrown }
  }
  return { attempts, thrown: undefined }
}

describe('withRetry HTTP status classification', () => {
  test('retries HTTP 408 Request Timeout and 409 Conflict', async () => {
    for (const status of [408, 409]) {
      const { attempts, thrown } = await attemptsFor(
        makeHttpError(status, { 'retry-after': '0' }),
      )
      expect(attempts).toBe(2)
      expect(thrown).toBeInstanceOf(CannotRetryError)
    }
  })

  test('does not retry non-retryable client errors', async () => {
    for (const status of [400, 403]) {
      const { attempts } = await attemptsFor(makeHttpError(status))
      expect(attempts).toBe(1)
    }
  })

  test('x-should-retry: false suppresses the 408 retry', async () => {
    const { attempts } = await attemptsFor(
      makeHttpError(408, { 'x-should-retry': 'false' }),
    )
    expect(attempts).toBe(1)
  })
})
