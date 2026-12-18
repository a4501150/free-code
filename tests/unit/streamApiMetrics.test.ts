import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import {
  applyStreamApiMetricsUpdate,
  createStreamApiMetrics,
} from '../../src/utils/messages.js'

describe('stream API metrics', () => {
  const T0 = new Date('2026-01-01T00:00:00.000Z').getTime()

  afterEach(() => {
    setSystemTime()
  })

  test('accumulates decode and prefill totals from request events', () => {
    setSystemTime(T0)
    const metrics = createStreamApiMetrics()

    applyStreamApiMetricsUpdate(metrics, {
      phase: 'request_start',
      ttftMs: 2_000,
      prefillTokens: 10_000,
    })
    setSystemTime(T0 + 1_000)
    applyStreamApiMetricsUpdate(metrics, {
      phase: 'stream_delta',
      chars: 400,
    })
    setSystemTime(T0 + 4_000)
    applyStreamApiMetricsUpdate(metrics, {
      phase: 'request_usage',
      prefillTokens: 12_000,
      outputTokens: 123,
    })
    setSystemTime(T0 + 5_000)
    applyStreamApiMetricsUpdate(metrics, { phase: 'request_end' })

    expect(metrics.doneDecodeMs).toBe(5_000)
    expect(metrics.doneDecodeTokens).toBe(123)
    expect(metrics.donePrefillMs).toBe(2_000)
    expect(metrics.donePrefillTokens).toBe(12_000)
    expect(metrics.decodeStartedAt).toBe(0)
    expect(metrics.prefillMs).toBe(0)
    expect(metrics.prefillTokens).toBe(0)
    expect(metrics.streamedChars).toBe(0)
    expect(metrics.outputTokens).toBe(0)
  })

  test('falls back to streamed-char estimate when usage has no output tokens', () => {
    setSystemTime(T0)
    const metrics = createStreamApiMetrics()

    applyStreamApiMetricsUpdate(metrics, {
      phase: 'request_start',
      ttftMs: 500,
      prefillTokens: 0,
    })
    applyStreamApiMetricsUpdate(metrics, {
      phase: 'stream_delta',
      chars: 4_000,
    })
    setSystemTime(T0 + 1_000)
    applyStreamApiMetricsUpdate(metrics, { phase: 'request_end' })

    expect(metrics.doneDecodeMs).toBe(1_000)
    expect(metrics.doneDecodeTokens).toBe(1_000)
  })

  test('finalizes an open request when the next request starts', () => {
    setSystemTime(T0)
    const metrics = createStreamApiMetrics()

    applyStreamApiMetricsUpdate(metrics, {
      phase: 'request_start',
      ttftMs: 100,
      prefillTokens: 50,
    })
    applyStreamApiMetricsUpdate(metrics, {
      phase: 'stream_delta',
      chars: 80,
    })
    setSystemTime(T0 + 1_000)
    applyStreamApiMetricsUpdate(metrics, {
      phase: 'request_start',
      ttftMs: 200,
      prefillTokens: 60,
    })

    expect(metrics.doneDecodeMs).toBe(1_000)
    expect(metrics.doneDecodeTokens).toBe(20)
    expect(metrics.donePrefillMs).toBe(100)
    expect(metrics.donePrefillTokens).toBe(50)
    expect(metrics.decodeStartedAt).toBe(T0 + 1_000)
    expect(metrics.prefillMs).toBe(200)
    expect(metrics.prefillTokens).toBe(60)
  })
})
