import type { ProviderType } from '../../../utils/settings/types.js'
import type {
  DomainStreamEvent,
  DomainStreamingResponse,
} from '../domain-transport.js'
import {
  DomainConnectionError,
  DomainTransportError,
  DomainUserAbortError,
} from '../domain-errors.js'
import type { NormalizeErrorFn } from '../adapter.js'

export function handleFetchError(
  error: unknown,
  signal: AbortSignal,
  providerType: ProviderType,
  normalizeError: NormalizeErrorFn,
): never {
  if (
    signal.aborted ||
    (error instanceof Error && error.name === 'AbortError')
  ) {
    throw new DomainUserAbortError()
  }

  const normalized = normalizeError(
    { cause: error, mid_stream: false },
    providerType,
  )
  throw new DomainConnectionError({
    normalized: { ...normalized, kind: 'transport' },
    cause: error,
    raw: error,
  })
}

export async function assertOkResponse(
  response: Response,
  providerType: ProviderType,
  normalizeError: NormalizeErrorFn,
): Promise<void> {
  if (response.ok) return

  const errorText = await response.text()
  const normalized = normalizeError(
    { status: response.status, body: errorText, headers: response.headers },
    providerType,
  )
  throw new DomainTransportError({
    normalized,
    status: response.status,
    headers: headersToRecord(response.headers),
    raw: { status: response.status, body: errorText },
  })
}

export function headersToRecord(headers: Headers): Record<string, string> {
  return Object.fromEntries(headers.entries())
}

export function assertResponseBody(
  response: Response,
  providerType: ProviderType,
): ReadableStream<Uint8Array> {
  if (!response.body) {
    throw new DomainConnectionError({
      normalized: {
        kind: 'transport',
        message: 'No response body',
        providerType,
        raw: null,
      },
      cause: null,
      raw: null,
    })
  }

  return response.body
}

/**
 * Wrap a Response so every non-empty body chunk calls `onActivity` as the
 * reader pulls it. Streaming paths use this to report wire liveness for
 * chunks that yield no domain event (opaque reasoning_details, usage-only,
 * keepalives) to the caller's idle watchdog.
 */
export function tapResponseActivity(
  response: Response,
  onActivity?: () => void,
): Response {
  if (!onActivity || !response.body) return response
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (chunk.length > 0) onActivity()
        controller.enqueue(chunk)
      },
    }),
  )
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

export function makeStreamingResponse(opts: {
  response: Response
  stream: AsyncGenerator<DomainStreamEvent>
  requestIdHeader: string
}): DomainStreamingResponse {
  return {
    stream: opts.stream,
    requestId: opts.response.headers.get(opts.requestIdHeader) ?? undefined,
    responseHeaders: headersToRecord(opts.response.headers),
    abort() {},
    release() {
      if (opts.response.body) {
        opts.response.body.cancel().catch(() => {})
      }
    },
  }
}
