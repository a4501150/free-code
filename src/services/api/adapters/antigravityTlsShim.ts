/**
 * ag-tls sidecar: TLS-shaping relay for Antigravity direct-mode requests.
 *
 * The official client talking to cloudcode-pa is a Go binary
 * (language_server / agy CLI), so routing our direct-mode fetches through
 * the vendored Go relay (scripts/agTls) presents the same TLS client class
 * — Go crypto/tls + HTTP/2 via ALPN — instead of this runtime's own stack.
 * The relay is REQUIRED in direct mode with no fallback: any other TLS
 * stack is a client-fingerprint mismatch that risks the account, so an
 * unavailable relay fails fast with a rebuild hint.
 *
 * On-demand provisioning: when the vendored binary is missing (a dev
 * checkout that never ran `bun run build`), the shim builds it via the
 * same logic as the build script — including auto-downloading the pinned
 * Go toolchain from go.dev when no system Go exists. This only works in a
 * source checkout; the compiled release binary ships the vendored relay
 * and, if it is somehow absent, fails fast without provisioning.
 *
 * Only the Code Assist backend hosts go through the relay; OAuth token
 * endpoints stay on the runtime's native stack (Google's generic OAuth
 * infra is fingerprint-agnostic, and proxy-pool tooling that impersonates
 * browsers there gets flagged — see the Antigravity-Manager findings).
 *
 * The relay protocol: POST to the sidecar with X-Target-Url carrying the
 * real upstream URL; see scripts/agTls/src/main.go.
 */
import { existsSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { logError } from '../../../utils/log.js'
import { DomainConnectionError } from '../domain-errors.js'

const VENDOR_DIR = 'vendor/antigravity-tls'

type ShimProcess = {
  kill(): void
  stdout: AsyncIterable<Uint8Array>
}

interface ShimState {
  base: string
  proc: ShimProcess
}

let shimPromise: Promise<ShimState | null> | null = null
let reportedUnavailable = false

function platformDir(): string {
  return `${process.arch}-${process.platform}`
}

function binaryName(): string {
  return process.platform === 'win32' ? 'ag-tls.exe' : 'ag-tls'
}

/** Candidate vendor locations: cwd (dev) and next to the binary (release). */
export function resolveAgTlsBinaryPaths(): string[] {
  const rel = join(VENDOR_DIR, platformDir(), binaryName())
  const candidates = [resolve(process.cwd(), rel)]
  try {
    candidates.push(resolve(dirname(process.execPath), rel))
  } catch {
    // process.execPath unavailable — cwd candidates only.
  }
  return candidates
}

function findAgTlsBinary(): string | null {
  for (const path of resolveAgTlsBinaryPaths()) {
    if (existsSync(path)) return path
  }
  return null
}

/** Build the vendored relay on demand; returns its path or null. */
async function defaultProvision(): Promise<string | null> {
  let mod: {
    ensureCurrentAgTls?: (opts?: { cwd?: string }) => Promise<void>
  }
  try {
    // Non-literal specifier: tsc must not resolve the scripts module (it is
    // not part of the compiled release binary; there the import just fails).
    const specifier = new URL('../../../../scripts/agTls.ts', import.meta.url)
      .href
    mod = (await import(specifier)) as typeof mod
  } catch {
    // Not a source checkout (release binary) — no on-demand provisioning.
    return null
  }
  if (typeof mod.ensureCurrentAgTls !== 'function') return null
  try {
    await mod.ensureCurrentAgTls()
  } catch (err) {
    logError(err as Error)
    return null
  }
  return findAgTlsBinary()
}

async function readReadyLine(
  stdout: AsyncIterable<Uint8Array>,
  timeoutMs: number,
): Promise<number | null> {
  const decoder = new TextDecoder()
  let buffer = ''
  const readLoop = (async () => {
    for await (const chunk of stdout) {
      buffer += decoder.decode(chunk, { stream: true })
      const match = buffer.match(/AGTLS_READY (\d+)/)
      if (match) return Number(match[1])
    }
    return null
  })()
  const timer = new Promise<null>(resolve => {
    setTimeout(() => resolve(null), timeoutMs).unref?.()
  })
  return Promise.race([readLoop, timer])
}

type SpawnFn = (binary: string) => ShimProcess | null

function defaultSpawn(binary: string): ShimProcess | null {
  try {
    // Bun.spawn's stdin stays open for the child's lifetime — the sidecar
    // treats stdin EOF as its shutdown signal, so it dies with us.
    const proc = Bun.spawn([binary], {
      cwd: dirname(binary),
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'ignore',
    })
    return proc as unknown as ShimProcess
  } catch (err) {
    logError(err as Error)
    return null
  }
}

/** Test hook: reset the singleton so a new shim attempt is made. */
export function resetAgTlsShim(): void {
  shimPromise = null
}

/**
 * Resolve (and lazily start) the relay singleton. Returns null when the
 * vendored binary is absent and cannot be provisioned — callers then fail
 * fast (no native-TLS fallback). The failure is logged once per process.
 */
export function getAgTlsShim(opts?: {
  spawnFn?: SpawnFn
  findBinary?: () => string | null
  provision?: () => Promise<string | null>
}): Promise<ShimState | null> {
  if (shimPromise) return shimPromise

  shimPromise = (async () => {
    let binary = (opts?.findBinary ?? findAgTlsBinary)()
    if (!binary) {
      // On-demand provisioning: build the vendored relay (auto-downloading
      // the Go toolchain when needed). Skipped when the lookup itself is
      // faked (tests inject findBinary without a real filesystem).
      if (opts?.provision) binary = await opts.provision()
      else if (!opts?.findBinary) binary = await defaultProvision()
    }
    if (!binary) return null

    const spawnFn = opts?.spawnFn ?? defaultSpawn
    const proc = spawnFn(binary)
    if (!proc) return null

    const port = await readReadyLine(proc.stdout, 10_000)
    if (port === null) {
      proc.kill()
      return null
    }

    const state: ShimState = { base: `http://127.0.0.1:${port}`, proc }
    const teardown = () => {
      try {
        proc.kill()
      } catch {
        // already gone
      }
    }
    process.once('exit', teardown)
    process.once('SIGINT', () => {
      teardown()
      process.exit(0)
    })
    process.once('SIGTERM', () => {
      teardown()
      process.exit(0)
    })
    return state
  })()

  shimPromise = shimPromise.then(
    shim => {
      if (!shim && !reportedUnavailable) {
        reportedUnavailable = true
        logError(
          new Error(
            '[antigravity-tls] relay unavailable — see the error surfaced by the adapter',
          ),
        )
      }
      return shim
    },
    err => {
      if (!reportedUnavailable) {
        reportedUnavailable = true
        logError(err as Error)
      }
      return null
    },
  )

  return shimPromise
}

function relayUnavailableError(): DomainConnectionError {
  return new DomainConnectionError({
    normalized: {
      kind: 'transport',
      message:
        'Antigravity direct mode requires the ag-tls TLS relay ' +
        '(vendor/antigravity-tls) — it presents the official Go TLS class to ' +
        'cloudcode-pa; using any other stack risks the account. The relay ' +
        'binary was not found and on-demand provisioning failed (see the ' +
        'logged error) — run `bun run build` (it downloads a Go toolchain ' +
        'when none is installed) and retry.',
      providerType: 'antigravity',
      raw: null,
    },
    cause: new Error('ag-tls relay unavailable'),
  })
}

/**
 * A fetch that routes through the ag-tls relay. REQUIRED for Antigravity
 * direct mode — there is deliberately NO fallback to the runtime's own TLS
 * stack, and a missing/unstartable relay is a hard error (fail fast beats
 * presenting a mismatched client fingerprint). OAuth token endpoints are
 * never routed through the relay.
 */
export async function getAntigravityTlsFetch(): Promise<
  typeof globalThis.fetch
> {
  const shim = await getAgTlsShim()
  if (!shim) throw relayUnavailableError()

  // Bun's fetch type carries a preconnect() member this wrapper doesn't
  // need; the adapter contract is the callable signature.
  const tlsFetch = async function antigravityTlsFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const targetUrl = typeof input === 'string' ? input : input.toString()
    const headers = new Headers(init?.headers)
    headers.set('X-Target-Url', targetUrl)
    return globalThis.fetch(shim.base, { ...init, headers })
  }
  return tlsFetch as unknown as typeof globalThis.fetch
}

/**
 * Optional relay fetch for direct Anthropic (api.anthropic.com) traffic with
 * the node24 TLS profile (Free Code's Node.js ClientHello). Returns null
 * when the relay is unavailable so callers can fall back to the native stack.
 */
export async function getClaudeTlsFetch(): Promise<
  typeof globalThis.fetch | null
> {
  const shim = await getAgTlsShim()
  if (!shim) return null

  const tlsFetch = async function claudeTlsFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const targetUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    const headers = new Headers(init?.headers)
    headers.set('X-Target-Url', targetUrl)
    headers.set('X-TLS-Profile', 'node24')
    return globalThis.fetch(shim.base, { ...init, headers })
  }
  return tlsFetch as unknown as typeof globalThis.fetch
}
