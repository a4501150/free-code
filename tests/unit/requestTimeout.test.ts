import { afterEach, describe, expect, test } from 'bun:test'
import {
  createTimeoutError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  FIRST_STREAM_EVENT_TIMEOUT_PHASE,
  formatTimeoutSettingsHint,
  getRequestTimeoutMs,
  getStreamIdleTimeoutMs,
  RequestAttempt,
  STREAM_IDLE_TIMEOUT_PHASE,
  withRequestTimeout,
} from '../../src/services/api/requestTimeout.js'
import {
  API_TIMEOUT_ERROR_MESSAGE,
  getAssistantMessageFromError,
} from '../../src/services/api/errors.js'
import { classifyAssistantText } from '../../src/components/messages/assistantTextModel.js'
import { getApiTimeoutHint } from '../../src/components/messages/systemApiErrorMessageModel.js'
import {
  DomainConnectionTimeoutError,
  DomainUserAbortError,
} from '../../src/services/api/domain-errors.js'
import { withRetry } from '../../src/services/api/withRetry.js'
import type { Message } from '../../src/types/message.js'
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
  test('defaults to 300s request timeout and 180s stream idle timeout', () => {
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

  test('hint names the setting layer that timed out', () => {
    config = setupTestConfig()
    expect(formatTimeoutSettingsHint()).toBe(
      'requestTimeoutMs=300000ms in freecode.json, try increasing it',
    )
    expect(
      formatTimeoutSettingsHint({
        layer: 'streamIdle',
        phase: STREAM_IDLE_TIMEOUT_PHASE,
        timeoutMs: 180_000,
      }),
    ).toBe('streamIdleTimeoutMs=180000ms in freecode.json, try increasing it')
    expect(
      formatTimeoutSettingsHint({
        layer: 'request',
        phase: FIRST_STREAM_EVENT_TIMEOUT_PHASE,
        timeoutMs: 300_000,
      }),
    ).toBe('requestTimeoutMs=300000ms in freecode.json, try increasing it')
    // Sessions persisted before structured timeout metadata carry the phase
    // only in the formatted error message.
    expect(
      formatTimeoutSettingsHint(
        undefined,
        `Request timed out after 30s (${STREAM_IDLE_TIMEOUT_PHASE})`,
      ),
    ).toBe('streamIdleTimeoutMs=180000ms in freecode.json, try increasing it')
  })

  test('final timeout message carries structured timeout metadata', () => {
    config = setupTestConfig()
    const error = createTimeoutError({
      providerType: 'anthropic',
      phase: STREAM_IDLE_TIMEOUT_PHASE,
      timeoutMs: 180_000,
      streamTruncated: true,
    })
    const message = getAssistantMessageFromError(error, 'test-model')
    expect(message.errorDetails).toBe(
      'Request timed out after 180s (between stream events)',
    )
    expect(message.timeout).toEqual({
      layer: 'streamIdle',
      phase: STREAM_IDLE_TIMEOUT_PHASE,
      timeoutMs: 180_000,
      streamTruncated: true,
    })
    expect(
      classifyAssistantText(API_TIMEOUT_ERROR_MESSAGE, false, message.timeout),
    ).toEqual({
      kind: 'error-text',
      text: 'Request timed out (streamIdleTimeoutMs=180000ms in freecode.json, try increasing it)',
      height: 1,
    })
    // Messages persisted before structured metadata keep the legacy fallback.
    expect(
      classifyAssistantText(
        API_TIMEOUT_ERROR_MESSAGE,
        false,
        undefined,
        message.errorDetails,
      ),
    ).toEqual({
      kind: 'error-text',
      text: 'Request timed out (streamIdleTimeoutMs=180000ms in freecode.json, try increasing it)',
      height: 1,
    })
  })

  test('retry notices preserve structured timeout metadata', async () => {
    config = setupTestConfig()
    const timeout = createTimeoutError({
      providerType: 'anthropic',
      phase: STREAM_IDLE_TIMEOUT_PHASE,
      timeoutMs: 45_000,
      streamTruncated: true,
    })
    const retryable = new DomainConnectionTimeoutError({
      normalized: timeout.normalized,
      headers: { 'retry-after': '0' },
      raw: timeout.raw,
    })
    const yielded: Message[] = []
    const gen = withRetry(
      async () => {
        throw retryable
      },
      {
        maxRetries: 1,
        model: 'test:model',
        thinkingConfig: { type: 'disabled' },
        querySource: 'sdk',
      },
    )
    try {
      while (true) {
        const next = await gen.next()
        if (next.done) break
        yielded.push(next.value)
      }
    } catch {}
    const notice = yielded.find(
      msg => msg.type === 'system' && msg.subtype === 'api_error',
    )
    if (notice?.type !== 'system' || notice.subtype !== 'api_error') {
      throw new Error('expected a retry notice')
    }
    expect(notice.error.timeout).toEqual({
      layer: 'streamIdle',
      phase: STREAM_IDLE_TIMEOUT_PHASE,
      timeoutMs: 45_000,
      streamTruncated: true,
    })
    expect(getApiTimeoutHint(notice.error)).toBe(
      ' · streamIdleTimeoutMs=180000ms in freecode.json, try increasing it',
    )
    expect(
      getApiTimeoutHint({
        message: 'upstream deadline exceeded',
        timeout: notice.error.timeout,
      }),
    ).toBe(
      ' · streamIdleTimeoutMs=180000ms in freecode.json, try increasing it',
    )
    expect(getApiTimeoutHint({ message: 'rate limited' })).toBeNull()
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
      phase: STREAM_IDLE_TIMEOUT_PHASE,
      timeoutMs: 30_000,
      streamTruncated: true,
    })
    expect(error.normalized.kind).toBe('transport')
    expect(error.timeout).toEqual({
      layer: 'streamIdle',
      phase: STREAM_IDLE_TIMEOUT_PHASE,
      timeoutMs: 30_000,
      streamTruncated: true,
    })
    expect(error.raw).toMatchObject({
      stream_truncated: true,
      mid_stream: true,
      timeoutMs: 30_000,
      phase: STREAM_IDLE_TIMEOUT_PHASE,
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
