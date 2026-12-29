import { afterEach, describe, expect, test } from 'bun:test'
import {
  createTimeoutError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  getRequestTimeoutMs,
  getStreamIdleTimeoutMs,
  RequestAttempt,
  withRequestTimeout,
} from '../../src/services/api/requestTimeout.js'
import {
  DomainConnectionTimeoutError,
  DomainUserAbortError,
} from '../../src/services/api/domain-errors.js'
import { setupTestConfig, type TestConfig } from '../helpers/testConfig.js'

let config: TestConfig | undefined
const originalApiTimeout = process.env.API_TIMEOUT_MS

afterEach(() => {
  config?.restore()
  config = undefined
  if (originalApiTimeout === undefined) delete process.env.API_TIMEOUT_MS
  else process.env.API_TIMEOUT_MS = originalApiTimeout
})

describe('timeout settings', () => {
  test('defaults to 300s request timeout and 30s stream idle timeout', () => {
    config = setupTestConfig()
    delete process.env.API_TIMEOUT_MS
    expect(getRequestTimeoutMs()).toBe(DEFAULT_REQUEST_TIMEOUT_MS)
    expect(getStreamIdleTimeoutMs()).toBe(DEFAULT_STREAM_IDLE_TIMEOUT_MS)
  })

  test('reads overrides from freecode.json settings', () => {
    config = setupTestConfig({
      requestTimeoutMs: 45_000,
      streamIdleTimeoutMs: 12_500,
    })
    expect(getRequestTimeoutMs()).toBe(45_000)
    expect(getStreamIdleTimeoutMs()).toBe(12_500)
  })

  test('legacy API_TIMEOUT_MS env is the fallback when unset in settings', () => {
    config = setupTestConfig()
    process.env.API_TIMEOUT_MS = '12345'
    expect(getRequestTimeoutMs()).toBe(12345)
  })

  test('settings override takes precedence over legacy env', () => {
    config = setupTestConfig({ requestTimeoutMs: 90_000 })
    process.env.API_TIMEOUT_MS = '12345'
    expect(getRequestTimeoutMs()).toBe(90_000)
  })
})

describe('createTimeoutError', () => {
  test('formats the duration and phase in the message', () => {
    const error = createTimeoutError({
      providerType: 'anthropic',
      phase: 'non-streaming request',
      timeoutMs: 300_000,
    })
    expect(error).toBeInstanceOf(DomainConnectionTimeoutError)
    expect(error.message).toBe(
      'Request timed out after 300s (non-streaming request)',
    )
  })

  test('marks watchdog timeouts as truncated mid-stream errors', () => {
    const error = createTimeoutError({
      providerType: 'openai-responses',
      phase: 'between stream events',
      timeoutMs: 30_000,
      streamTruncated: true,
    })
    expect(error.normalized.kind).toBe('transport')
    expect(error.raw).toMatchObject({
      stream_truncated: true,
      mid_stream: true,
      timeoutMs: 30_000,
      phase: 'between stream events',
    })
  })
})

describe('withRequestTimeout', () => {
  test('aborts the attempt and rejects with a timeout error', async () => {
    const attempt = new RequestAttempt(new AbortController().signal)
    let sawAbort = false
    const promise = withRequestTimeout({
      attempt,
      providerType: 'anthropic',
      phase: 'stream connect/response headers',
      timeoutMs: 15,
      run: signal =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            sawAbort = true
            reject(new Error('aborted'))
          })
        }),
    })

    await expect(promise).rejects.toBeInstanceOf(DomainConnectionTimeoutError)
    expect(sawAbort).toBe(true)
    expect(attempt.isTimedOut).toBe(true)
    expect(attempt.signal.aborted).toBe(true)
    attempt.dispose()
  })

  test('does not convert a user abort into a timeout', async () => {
    const userController = new AbortController()
    const attempt = new RequestAttempt(userController.signal)
    const promise = withRequestTimeout({
      attempt,
      providerType: 'anthropic',
      phase: 'non-streaming request',
      timeoutMs: 1_000,
      run: signal =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () =>
            reject(new DomainUserAbortError()),
          )
        }),
    })

    userController.abort()
    await expect(promise).rejects.toBeInstanceOf(DomainUserAbortError)
    expect(attempt.isTimedOut).toBe(false)
    attempt.dispose()
  })

  test('resolves before the timeout and clears the timer', async () => {
    const attempt = new RequestAttempt(new AbortController().signal)
    const result = await withRequestTimeout({
      attempt,
      providerType: 'anthropic',
      phase: 'non-streaming request',
      timeoutMs: 1_000,
      run: async () => 'ok',
    })
    expect(result).toBe('ok')
    expect(attempt.signal.aborted).toBe(false)
    attempt.dispose()
  })
})
