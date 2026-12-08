/**
 * Unit tests: the ag-tls TLS-shaping relay shim.
 *
 * Verifies relay lifecycle (spawn, ready-line handshake, kill on failure)
 * and that the wrapped fetch re-originates requests through the relay with
 * X-Target-Url while preserving the caller's headers.
 */
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import {
  getAgTlsShim,
  getAntigravityTlsFetch,
  resetAgTlsShim,
  resolveAgTlsBinaryPaths,
  type ShimProcess,
} from '../../src/services/api/adapters/antigravityTlsShim.js'

function fakeProcess(
  readyLine: string | null,
  killed: { value: boolean },
): ShimProcess {
  return {
    kill() {
      killed.value = true
    },
    stdout: (async function* () {
      if (readyLine !== null) yield new TextEncoder().encode(readyLine)
    })(),
  }
}

const realFetch = globalThis.fetch

beforeEach(() => {
  resetAgTlsShim()
})

afterEach(() => {
  resetAgTlsShim()
  globalThis.fetch = realFetch
})

describe('antigravityTlsShim', () => {
  test('vendor candidates include the cwd vendor layout', () => {
    const paths = resolveAgTlsBinaryPaths()
    expect(paths[0]).toContain('vendor/antigravity-tls')
    expect(paths[0]).toContain(`${process.arch}-${process.platform}`)
  })

  test('resolves the relay from the ready line and routes fetches through it', async () => {
    const killed = { value: false }
    const shim = await getAgTlsShim({
      findBinary: () => '/fake/ag-tls',
      spawnFn: () => fakeProcess('AGTLS_READY 41234\n', killed),
    })
    expect(shim).not.toBeNull()
    expect(shim!.base).toBe('http://127.0.0.1:41234')

    const fetch = await getAntigravityTlsFetch()
    expect(fetch).not.toBe(realFetch)

    let capturedUrl: string | undefined
    let capturedInit: RequestInit | undefined
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedInit = init
      return new Response('ok')
    }) as typeof globalThis.fetch

    const response = await fetch(
      'https://cloudcode-pa.googleapis.com/v1internal:generateContent',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok',
          'Content-Type': 'application/json',
        },
        body: '{"project":"p"}',
      },
    )
    expect(response.status).toBe(200)
    expect(capturedUrl).toBe('http://127.0.0.1:41234')
    const headers = new Headers(capturedInit!.headers)
    expect(headers.get('x-target-url')).toBe(
      'https://cloudcode-pa.googleapis.com/v1internal:generateContent',
    )
    expect(headers.get('authorization')).toBe('Bearer tok')
    expect(headers.get('content-type')).toBe('application/json')
    expect(capturedInit!.method).toBe('POST')
    expect(capturedInit!.body).toBe('{"project":"p"}')
    expect(killed.value).toBe(false)
  })

  test('fails fast (no fallback) when the binary is absent', async () => {
    const shim = await getAgTlsShim({
      findBinary: () => null,
      spawnFn: () => {
        throw new Error('should not spawn')
      },
    })
    expect(shim).toBeNull()
    let rejected: unknown = null
    try {
      await getAntigravityTlsFetch()
    } catch (err) {
      rejected = err
    }
    expect(rejected).toBeInstanceOf(Error)
    expect((rejected as Error).message).toContain('ag-tls TLS relay')
  })

  test('provisions the relay on demand when the binary is missing', async () => {
    const killed = { value: false }
    let provisioned = false
    const shim = await getAgTlsShim({
      findBinary: () => (provisioned ? '/fake/ag-tls' : null),
      provision: async () => {
        provisioned = true
        return '/fake/ag-tls'
      },
      spawnFn: () => fakeProcess('AGTLS_READY 41235\n', killed),
    })
    expect(shim).not.toBeNull()
    expect(shim!.base).toBe('http://127.0.0.1:41235')
  })

  test('fails fast when on-demand provisioning cannot produce the binary', async () => {
    const shim = await getAgTlsShim({
      findBinary: () => null,
      provision: async () => null,
      spawnFn: () => {
        throw new Error('should not spawn')
      },
    })
    expect(shim).toBeNull()
  })

  test('kills the child when the ready line never arrives', async () => {
    const killed = { value: false }
    const shim = await getAgTlsShim({
      findBinary: () => '/fake/ag-tls',
      spawnFn: () => fakeProcess(null, killed),
    })
    expect(shim).toBeNull()
    expect(killed.value).toBe(true)
    let rejected: unknown = null
    try {
      await getAntigravityTlsFetch()
    } catch (err) {
      rejected = err
    }
    expect(rejected).toBeInstanceOf(Error)
  })
})
