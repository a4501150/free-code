import { createHash } from 'crypto'
import { spawnSync } from 'child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { join, resolve } from 'path'
import { tmpdir } from 'os'

// The ag-tls TLS-shaping relay (see scripts/agTls/src/main.go): re-originates
// Antigravity direct-mode requests with a genuine Go crypto/tls client —
// the same TLS class as the official language_server / agy CLI. The relay is
// REQUIRED (no runtime fallback): presenting any other TLS stack to
// cloudcode-pa is a client-fingerprint mismatch that risks the account.
//
// The vendored binary is keyed by a hash of the sidecar source, so any source
// change rebuilds. When no system Go toolchain exists, a pinned one is
// downloaded from go.dev into vendor/golang (GOTOOLCHAIN=local keeps it
// hermetic — it never fetches newer toolchains). Failure to produce the
// binary FAILS the build.
const AG_TLS_VENDOR_DIR = 'vendor/antigravity-tls'
const SOURCE_DIR = join(import.meta.dir, 'agTls')
const GO_VERSION = '1.26.0'
const GOLANG_VENDOR_DIR = 'vendor/golang'

/** Vendor layout matches agent-browser/search-tools: <arch>-<platform>/<exe>. */
function platformDir(): string {
  return `${process.arch}-${process.platform}`
}

function binaryName(): string {
  return process.platform === 'win32' ? 'ag-tls.exe' : 'ag-tls'
}

// Go's own platform key for go.dev/dl assets.
function goPlatformKey(): string | null {
  if (process.platform === 'darwin')
    return process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-amd64'
  if (process.platform === 'linux')
    return process.arch === 'arm64' ? 'linux-arm64' : 'linux-amd64'
  if (process.platform === 'win32' && process.arch === 'x64')
    return 'windows-amd64'
  return null
}

export function agTlsPaths(cwd: string) {
  const binDir = resolve(cwd, AG_TLS_VENDOR_DIR, platformDir())
  return {
    binDir,
    binPath: join(binDir, binaryName()),
    markerPath: join(binDir, `${binaryName()}.version`),
  }
}

/** Hash of the sidecar source the vendored binary was built from. */
export function agTlsSourceHash(): string {
  const hasher = createHash('sha256')
  for (const name of ['go.mod', 'go.sum', join('src', 'main.go')]) {
    const filePath = join(SOURCE_DIR, name)
    if (name === 'go.sum' && !existsSync(filePath)) continue
    hasher.update(readFileSync(filePath, 'utf8'))
  }
  return hasher.digest('hex')
}

/**
 * Source hash recorded for the vendored binary, or null when the executable
 * or a readable, non-empty marker is absent.
 */
export function readInstalledAgTlsSourceHash(cwd: string): string | null {
  const { binPath, markerPath } = agTlsPaths(cwd)
  if (!existsSync(binPath)) return null
  try {
    const hash = readFileSync(markerPath, 'utf8').trim()
    return hash.length > 0 ? hash : null
  } catch {
    return null
  }
}

function run(
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: Record<string, string> },
) {
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    cwd: opts?.cwd,
    env: { ...process.env, ...opts?.env },
  })
}

/** A working `go` binary path: the system toolchain, or a vendored download. */
async function resolveGoToolchain(cwd: string): Promise<string> {
  if (run('go', ['version']).status === 0) return 'go'

  const platformKey = goPlatformKey()
  if (!platformKey) {
    throw new Error(
      `no Go toolchain and no go.dev build published for ${platformDir()}; install Go ${GO_VERSION} manually`,
    )
  }

  const goRoot = resolve(cwd, GOLANG_VENDOR_DIR, `go${GO_VERSION}`)
  const goBin = join(
    goRoot,
    'bin',
    process.platform === 'win32' ? 'go.exe' : 'go',
  )
  if (!existsSync(goBin)) {
    const archive = `go${GO_VERSION}.${platformKey}.${
      process.platform === 'win32' ? 'zip' : 'tar.gz'
    }`
    const url = `https://go.dev/dl/${archive}`
    console.log(`No Go toolchain found; downloading ${url}...`)
    const tmpRoot = mkdtempSync(join(tmpdir(), 'freecode-golang-'))
    try {
      const archivePath = join(tmpRoot, archive)
      const response = await fetch(url)
      if (!response.ok)
        throw new Error(`download failed: HTTP ${response.status} ${url}`)
      await Bun.write(archivePath, response)

      mkdirSync(goRoot, { recursive: true })
      // Archives extract to a single go/ root directory.
      const extract = run('tar', ['-xf', archivePath, '-C', goRoot], {
        cwd: tmpRoot,
      })
      if (extract.status !== 0)
        throw new Error(`extract failed: ${extract.stderr}`)
      // Fold go/ up into goRoot so the layout is version-stable.
      const nested = join(goRoot, 'go')
      if (existsSync(nested) && nested !== goRoot) {
        for (const entry of require('fs').readdirSync(nested)) {
          renameSync(join(nested, entry), join(goRoot, entry))
        }
        rmSync(nested, { recursive: true, force: true })
      }
      if (!existsSync(goBin))
        throw new Error(`extracted archive missing ${goBin}`)
      chmodSync(goBin, 0o755)
      console.log(`Vendored Go ${GO_VERSION} at ${goRoot}`)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  }
  return goBin
}

/**
 * Compile the sidecar for the current platform into vendor, atomically
 * replacing the previous binary, and write the source-hash marker last (the
 * completeness signal for later runs). Any failure throws — the relay is
 * mandatory and a build without it must not ship.
 */
export async function ensureCurrentAgTls(options?: {
  cwd?: string
}): Promise<void> {
  const cwd = options?.cwd ?? process.cwd()
  const expected = agTlsSourceHash()
  if (readInstalledAgTlsSourceHash(cwd) === expected) return

  const goBin = await resolveGoToolchain(cwd)
  const { binDir, binPath, markerPath } = agTlsPaths(cwd)
  mkdirSync(binDir, { recursive: true })
  const stagingDir = mkdtempSync(join(binDir, '.ag-tls-build-'))
  try {
    const stagedBin = join(stagingDir, binaryName())
    const res = run(
      goBin,
      ['build', '-trimpath', '-ldflags', '-s -w', '-o', stagedBin, './src'],
      {
        cwd: SOURCE_DIR,
        env: {
          // Never let the vendored toolchain fetch newer toolchains.
          GOTOOLCHAIN: 'local',
          // Keep build caches inside the (gitignored) vendor tree.
          GOCACHE: resolve(cwd, GOLANG_VENDOR_DIR, 'gocache'),
          GOMODCACHE: resolve(cwd, GOLANG_VENDOR_DIR, 'gomodcache'),
        },
      },
    )
    if (res.status !== 0) throw new Error(`go build failed: ${res.stderr}`)

    chmodSync(stagedBin, 0o755)
    // Staged inside binDir, so the swap is an atomic same-directory rename.
    renameSync(stagedBin, binPath)

    const stagedMarker = join(stagingDir, `${binaryName()}.version`)
    writeFileSync(stagedMarker, `${expected}\n`)
    renameSync(stagedMarker, markerPath)
  } finally {
    rmSync(stagingDir, { recursive: true, force: true })
  }
  console.log(`Built ${AG_TLS_VENDOR_DIR}/${platformDir()}/${binaryName()}`)
}
