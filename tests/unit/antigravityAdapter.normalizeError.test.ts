/**
 * Unit tests: Antigravity adapter error normalization.
 *
 * Covers Google gRPC status mapping, in-band errors at HTTP 200, and the
 * context-overflow reclassification.
 */
import { describe, test, expect } from 'bun:test'
import { antigravityAdapter } from '../../src/services/api/adapters/antigravity-adapter-impl.js'
import { DomainTransportError } from '../../src/services/api/domain-errors.js'

describe('Antigravity adapter: normalizeError', () => {
  test('maps RESOURCE_EXHAUSTED to rate_limit', () => {
    const normalized = antigravityAdapter.normalizeError(
      {
        status: 429,
        body: JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded for the model',
          },
        }),
      },
      'antigravity',
    )
    expect(normalized.kind).toBe('rate_limit')
    expect(normalized.providerType).toBe('antigravity')
  })

  test('maps UNAUTHENTICATED and PERMISSION_DENIED to auth', () => {
    for (const status of ['UNAUTHENTICATED', 'PERMISSION_DENIED']) {
      const normalized = antigravityAdapter.normalizeError(
        {
          status: status === 'UNAUTHENTICATED' ? 401 : 403,
          body: JSON.stringify({
            error: { code: 401, status, message: 'no access' },
          }),
        },
        'antigravity',
      )
      expect(normalized.kind).toBe('auth')
    }
  })

  test('surfaces TOS_VIOLATION as an account ban with the appeal URL', () => {
    const normalized = antigravityAdapter.normalizeError(
      {
        status: 403,
        body: JSON.stringify({
          error: {
            code: 403,
            message:
              'This service has been disabled in this account for violation of Terms of Service.',
            status: 'PERMISSION_DENIED',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                reason: 'TOS_VIOLATION',
                domain: 'cloudcode-pa.googleapis.com',
                metadata: {
                  uiMessage: 'true',
                  appeal_url: 'https://forms.gle/hGzM9MEUv2azZsrb9',
                },
              },
            ],
          },
        }),
      },
      'antigravity',
    )
    expect(normalized.kind).toBe('auth')
    expect(normalized.message).toContain('banned')
    expect(normalized.message).toContain(
      'https://forms.gle/hGzM9MEUv2azZsrb9',
    )
  })

  test('recognizes VALIDATION_REQUIRED as re-verification, not a ban', () => {
    const normalized = antigravityAdapter.normalizeError(
      {
        status: 403,
        body: JSON.stringify({
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: 'verification required',
            details: [{ reason: 'VALIDATION_REQUIRED' }],
          },
        }),
      },
      'antigravity',
    )
    expect(normalized.kind).toBe('auth')
    expect(normalized.message).toContain('re-verification')
    expect(normalized.message).not.toContain('banned')
  })

  test('reclassifies INVALID_ARGUMENT token-count overflow as context_overflow', () => {
    const normalized = antigravityAdapter.normalizeError(
      {
        status: 400,
        body: JSON.stringify({
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message:
              'The input token count (202188) exceeds the maximum number of tokens allowed (131072).',
          },
        }),
      },
      'antigravity',
    )
    expect(normalized.kind).toBe('context_overflow')
  })

  test('maps UNAVAILABLE / INTERNAL to server', () => {
    const normalized = antigravityAdapter.normalizeError(
      {
        status: 503,
        body: JSON.stringify({
          error: { code: 503, status: 'UNAVAILABLE', message: 'try later' },
        }),
      },
      'antigravity',
    )
    expect(normalized.kind).toBe('server')
  })

  test('treats non-JSON error bodies as generic HTTP errors', () => {
    const normalized = antigravityAdapter.normalizeError(
      { status: 500, body: '<html>oops</html>' },
      'antigravity',
    )
    expect(normalized.kind).toBe('server')
  })

  test('surfaces in-band RPC errors from SSE frames at HTTP 200', async () => {
    const DISCOVERY = {
      cloudaicompanionProject: { id: 'proj-inband' },
    }
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY), { status: 200 })
      }
      return new Response(
        [
          `data: ${JSON.stringify({
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'quota exhausted',
            },
          })}\n\n`,
        ].join(''),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      )
    }) as typeof globalThis.fetch

    const result = await antigravityAdapter.createStream(
      {
        providerName: 'inband-test',
        config: {
          type: 'antigravity',
          baseUrl: 'http://localhost:9999/antigravity',
          models: [{ id: 'gemini-3-flash' }],
          auth: { active: 'bearer', bearer: { token: 'proxy-secret' } },
        },
      },
      {
        model: 'gemini-3-flash',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        maxTokens: 100,
      },
      new AbortController().signal,
    )

    let threw: unknown
    try {
      for await (const _event of result.stream) {
        // drain until the error surfaces
      }
    } catch (err) {
      threw = err
    }
    expect(threw).toBeInstanceOf(DomainTransportError)
    expect((threw as DomainTransportError).normalized.kind).toBe('rate_limit')
  })

  test('surfaces in-band errors nested under response.error', async () => {
    const DISCOVERY = {
      cloudaicompanionProject: { id: 'proj-inband-nested' },
    }
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input)
      if (url.includes('loadCodeAssist')) {
        return new Response(JSON.stringify(DISCOVERY), { status: 200 })
      }
      return new Response(
        [
          `data: ${JSON.stringify({
            response: {
              error: {
                code: 403,
                status: 'PERMISSION_DENIED',
                message: 'project disabled',
              },
            },
          })}\n\n`,
        ].join(''),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      )
    }) as typeof globalThis.fetch

    const result = await antigravityAdapter.createStream(
      {
        providerName: 'inband-nested-test',
        config: {
          type: 'antigravity',
          baseUrl: 'http://localhost:9999/antigravity',
          models: [{ id: 'gemini-3-flash' }],
          auth: { active: 'bearer', bearer: { token: 'proxy-secret' } },
        },
      },
      {
        model: 'gemini-3-flash',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        maxTokens: 100,
      },
      new AbortController().signal,
    )

    let threw: unknown
    try {
      for await (const _event of result.stream) {
        // drain until the error surfaces
      }
    } catch (err) {
      threw = err
    }
    expect(threw).toBeInstanceOf(DomainTransportError)
    expect((threw as DomainTransportError).normalized.kind).toBe('auth')
  })
})
