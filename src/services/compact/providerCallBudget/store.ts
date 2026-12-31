import { createHash } from 'crypto'
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from 'fs'
import { join } from 'path'
import { logForDebugging } from '../../../utils/debug.js'
import { getClaudeConfigHomeDir } from '../../../utils/envUtils.js'

const CALL_COUNTS_DIR = 'provider-call-counts'

// In-process mirror of the append-only logs. Keyed by `counterKey`.
const counts = new Map<string, number>()

function normalizeProviderName(providerName: string): string {
  return providerName.trim().toLowerCase()
}

function safeComponent(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-')
}

function fileComponent(cacheKey: string): string {
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(cacheKey)) return cacheKey
  return createHash('sha256').update(cacheKey).digest('hex')
}

function counterKey(providerName: string, cacheKey: string): string {
  return `${normalizeProviderName(providerName)}\0${cacheKey}`
}

export function getProviderCallCountPath(
  providerName: string,
  cacheKey: string,
): string {
  return join(
    getClaudeConfigHomeDir(),
    CALL_COUNTS_DIR,
    safeComponent(normalizeProviderName(providerName)),
    `${fileComponent(cacheKey)}.log`,
  )
}

function parseCallCount(content: string): number {
  let total = 0
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const value = Number(line)
    if (Number.isInteger(value) && value > 0) {
      total += value
    } else {
      // Conservative: a torn/unknown line still represents a call attempt.
      total += 1
    }
  }
  return total
}

function readCountFromDisk(
  providerName: string,
  cacheKey: string,
): number | undefined {
  const path = getProviderCallCountPath(providerName, cacheKey)
  try {
    return parseCallCount(readFileSync(path, 'utf8'))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return undefined
    logForDebugging(
      `provider-call-budget: failed to read ${path}: ${String(error)}`,
      { level: 'warn' },
    )
    return undefined
  }
}

function appendIncrement(path: string, value: number): void {
  try {
    mkdirSync(join(path, '..'), { recursive: true })
    let prefix = ''
    try {
      const existing = readFileSync(path, 'utf8')
      if (existing.length > 0 && !existing.endsWith('\n')) prefix = '\n'
    } catch {
      // New file: no prefix needed.
    }
    appendFileSync(path, `${prefix}${value}\n`, { mode: 0o600 })
  } catch (error) {
    logForDebugging(
      `provider-call-budget: failed to append ${path}: ${String(error)}`,
      { level: 'warn' },
    )
  }
}

function loadCount(providerName: string, cacheKey: string): number {
  const key = counterKey(providerName, cacheKey)
  const cached = counts.get(key)
  if (cached !== undefined) return cached
  const disk = readCountFromDisk(providerName, cacheKey) ?? 0
  counts.set(key, disk)
  return disk
}

/**
 * Record one outbound adapter attempt for this provider session. Called before
 * the HTTP request so retries and crash-restarts stay conservative.
 */
export function recordProviderCall(
  providerName: string,
  cacheKey: string,
): void {
  const key = counterKey(providerName, cacheKey)
  const next = loadCount(providerName, cacheKey) + 1
  counts.set(key, next)
  appendIncrement(getProviderCallCountPath(providerName, cacheKey), 1)
}

/**
 * Return the persisted call count, raising it to `baseline` when the log is
 * missing or behind the transcript (sessions that predate this feature). The
 * delta is persisted so later retries/forks are counted from the seed.
 */
export function ensureProviderCallCountAtLeast(
  providerName: string,
  cacheKey: string,
  baseline: number,
): number {
  const current = loadCount(providerName, cacheKey)
  if (current >= baseline) return current
  const key = counterKey(providerName, cacheKey)
  counts.set(key, baseline)
  appendIncrement(
    getProviderCallCountPath(providerName, cacheKey),
    baseline - current,
  )
  return baseline
}

export function getProviderCallCount(
  providerName: string,
  cacheKey: string,
): number {
  return loadCount(providerName, cacheKey)
}

export function resetProviderCallBudgetCacheForTests(): void {
  counts.clear()
}

export async function cleanupProviderCallBudget(
  cutoffDate: Date,
): Promise<void> {
  const rootDir = join(getClaudeConfigHomeDir(), CALL_COUNTS_DIR)
  let providerDirs
  try {
    providerDirs = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const providerDir of providerDirs) {
    if (!providerDir.isDirectory()) continue
    const dirPath = join(rootDir, providerDir.name)
    let entries
    try {
      entries = readdirSync(dirPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const path = join(dirPath, entry.name)
      try {
        if (statSync(path).mtime < cutoffDate) unlinkSync(path)
      } catch (error) {
        logForDebugging(
          `provider-call-budget: failed to clean ${path}: ${String(error)}`,
          { level: 'warn' },
        )
      }
    }
    try {
      rmdirSync(dirPath)
    } catch {
      // Not empty / already gone.
    }
  }
  try {
    rmdirSync(rootDir)
  } catch {
    // Not empty / already gone.
  }
}
