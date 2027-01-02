import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  type ProviderType,
} from '../../utils/settings/types.js'
import type { DomainTimeoutInfo, TimeoutLayer } from '../../types/domain.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import { createAbortController } from '../../utils/abortController.js'
import { DomainConnectionTimeoutError } from './domain-errors.js'

export {
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  type DomainTimeoutInfo,
  type TimeoutLayer,
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_TIMEOUT_MS
    ? value
    : undefined
}

function legacyApiTimeoutMs(): number | undefined {
  const raw = process.env.API_TIMEOUT_MS
  if (!raw) return undefined
  const value = parseInt(raw, 10)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/**
 * Layer 1 timeout: non-streaming requests, streaming connect/response headers,
 * and time to the first stream event.
 */
export function getRequestTimeoutMs(): number {
  return (
    positiveNumber(getInitialSettings().requestTimeoutMs) ??
    legacyApiTimeoutMs() ??
    DEFAULT_REQUEST_TIMEOUT_MS
  )
}

export const STREAM_IDLE_TIMEOUT_PHASE = 'between stream events'
export const FIRST_STREAM_EVENT_TIMEOUT_PHASE = 'before first stream event'

/** Layer 2 timeout: max silent gap between stream events after the first. */
export function getStreamIdleTimeoutMs(): number {
  return (
    positiveNumber(getInitialSettings().streamIdleTimeoutMs) ??
    DEFAULT_STREAM_IDLE_TIMEOUT_MS
  )
}

export function formatTimeoutDuration(timeoutMs: number): string {
  if (timeoutMs >= 1000 && timeoutMs % 1000 === 0) return `${timeoutMs / 1000}s`
  if (timeoutMs >= 1000) return `${Number((timeoutMs / 1000).toFixed(1))}s`
  return `${timeoutMs}ms`
}

export function createTimeoutError(opts: {
  providerType: ProviderType
  phase: string
  timeoutMs: number
  layer: TimeoutLayer
  cause?: unknown
  streamTruncated?: boolean
}): DomainConnectionTimeoutError {
  const timeout: DomainTimeoutInfo = {
    layer: opts.layer,
    phase: opts.phase,
    timeoutMs: opts.timeoutMs,
    ...(opts.streamTruncated && { streamTruncated: true }),
  }
  const raw = opts.streamTruncated
    ? {
        stream_truncated: true,
        mid_stream: true,
        timeoutMs: opts.timeoutMs,
        phase: opts.phase,
      }
    : { timeoutMs: opts.timeoutMs, phase: opts.phase }
  return new DomainConnectionTimeoutError({
    normalized: {
      kind: 'transport',
      message: `Request timed out after ${formatTimeoutDuration(opts.timeoutMs)} (${opts.phase})`,
      providerType: opts.providerType,
      timeout,
      raw,
    },
    ...(opts.cause !== undefined && { cause: opts.cause }),
    raw,
  })
}

// Transcripts written before structured timeout metadata only carry the
// phase in the formatted error message.
function timeoutLayerFromLegacyMessage(message?: string | null): TimeoutLayer {
  return message?.includes(`(${STREAM_IDLE_TIMEOUT_PHASE})`)
    ? 'streamIdle'
    : 'request'
}

export function formatTimeoutSettingsHint(
  timeout?: DomainTimeoutInfo | null,
  legacyErrorMessage?: string | null,
): string {
  const layer =
    timeout?.layer ?? timeoutLayerFromLegacyMessage(legacyErrorMessage)
  const setting =
    layer === 'streamIdle' ? 'streamIdleTimeoutMs' : 'requestTimeoutMs'
  const timeoutMs =
    layer === 'streamIdle' ? getStreamIdleTimeoutMs() : getRequestTimeoutMs()
  return `${setting}=${timeoutMs}ms in freecode.json, try increasing it`
}

/** One attempt's AbortController linked to the user's abort signal. */
export class RequestAttempt {
  private readonly controller = createAbortController()
  private timedOut = false
  private disposed = false
  private readonly userSignal: AbortSignal | undefined
  private readonly onUserAbort = () => this.controller.abort()

  constructor(userSignal?: AbortSignal) {
    this.userSignal = userSignal
    if (userSignal?.aborted) this.controller.abort()
    else userSignal?.addEventListener('abort', this.onUserAbort, { once: true })
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  get isTimedOut(): boolean {
    return this.timedOut
  }

  get userAborted(): boolean {
    return this.userSignal?.aborted ?? false
  }

  markTimedOut(): void {
    this.timedOut = true
    this.controller.abort()
  }

  abort(): void {
    this.controller.abort()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.userSignal?.removeEventListener('abort', this.onUserAbort)
  }
}

/**
 * Run an adapter call under the Layer 1 wall-clock timeout. The timeout aborts
 * the attempt controller and rejects even if the adapter ignores the signal.
 */
export async function withRequestTimeout<T>(opts: {
  attempt: RequestAttempt
  providerType: ProviderType
  phase: string
  timeoutMs?: number
  layer?: TimeoutLayer
  run: (signal: AbortSignal) => Promise<T>
}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? getRequestTimeoutMs()
  const layer = opts.layer ?? 'request'
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutError = (cause?: unknown) =>
    createTimeoutError({
      providerType: opts.providerType,
      phase: opts.phase,
      timeoutMs,
      layer,
      cause,
    })
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      opts.attempt.markTimedOut()
      reject(timeoutError())
    }, timeoutMs)
  })

  try {
    return await Promise.race([opts.run(opts.attempt.signal), timeoutPromise])
  } catch (error) {
    if (error instanceof DomainConnectionTimeoutError) throw error
    if (opts.attempt.isTimedOut && !opts.attempt.userAborted) {
      throw timeoutError(error)
    }
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Run one adapter call under the request timeout and dispose its attempt. */
export async function runWithRequestTimeout<T>(opts: {
  signal?: AbortSignal
  providerType: ProviderType
  phase: string
  timeoutMs?: number
  layer?: TimeoutLayer
  run: (signal: AbortSignal) => Promise<T>
}): Promise<T> {
  const attempt = new RequestAttempt(opts.signal)
  try {
    return await withRequestTimeout({
      attempt,
      providerType: opts.providerType,
      phase: opts.phase,
      timeoutMs: opts.timeoutMs,
      layer: opts.layer,
      run: opts.run,
    })
  } finally {
    attempt.dispose()
  }
}
