/**
 * Cross-turn polling brake for callers that spin turn-by-turn inspecting
 * running background tasks instead of parking.
 *
 * `waitNudge.ts` only flags blocking foreground commands (`sleep`, loops,
 * `tail -f`). Models with a strong subagent tool-calling prior bypass it by
 * polling across turns with `BackgroundTaskList`, `Read` on the task's output
 * file, short `sleep`s, `tail`/`cat`/`wc`, `ps`, or no-ops (`echo`, `true`).
 *
 * The brake leaves a single legitimate peek untouched. Starting on the second
 * consecutive pure-poll turn (zero forward work), it holds the loop until an
 * owned task notifies, a message arrives, the abort signal fires, or an
 * escalating backoff expires — waking early on output-file growth for
 * output peeks so dev-server ready-line watches never deadlock.
 */

import { stat } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import type { DomainToolUseBlock } from '../../types/domain.js'
import type { TaskState } from '../../tasks/types.js'
import { BACKGROUND_TASK_LIST_TOOL_NAME } from '../../tools/BackgroundTaskListTool/constants.js'
import { BASH_TOOL_NAME } from '../../tools/BashTool/toolName.js'
import { FILE_READ_TOOL_NAME } from '../../tools/FileReadTool/prompt.js'
import {
  extractCommandArguments,
  parseCommandRaw,
  type Node,
} from '../bash/parser.js'
import { subscribeToCommandQueue } from '../messageQueueManager.js'
import { getTaskOutputPath } from './diskOutput.js'

export type PollTurnKind = 'none' | 'status-poll' | 'output-poll'

export type PollBrakeWake =
  | 'signal'
  | 'tasks-finished'
  | 'output-grew'
  | 'timeout'
  | 'abort'

export type PollBrakeResult = {
  wake: PollBrakeWake
  waitedMs: number
}

/** First consecutive pure-poll turn is allowed immediately; the brake engages at 2+. */
export const POLL_BRAKE_THRESHOLD = 2

export const POLL_BRAKE_STATUS_INITIAL_CAP_MS = 60_000
export const POLL_BRAKE_STATUS_MAX_CAP_MS = 300_000
export const POLL_BRAKE_OUTPUT_INITIAL_FLOOR_MS = 5_000
export const POLL_BRAKE_OUTPUT_MAX_FLOOR_MS = 30_000
export const POLL_BRAKE_OUTPUT_INITIAL_CAP_MS = 60_000
export const POLL_BRAKE_OUTPUT_MAX_CAP_MS = 180_000
export const POLL_BRAKE_OUTPUT_CHECK_INTERVAL_MS = 2_000

const NOOP_WAIT_CMDS = new Set(['sleep', 'true', ':', 'echo', 'printf', 'date'])
const PROC_CHECK_CMDS = new Set(['ps', 'pgrep', 'jobs'])
const OUTPUT_PEEK_CMDS = new Set([
  'tail',
  'head',
  'cat',
  'wc',
  'grep',
  'rg',
  'awk',
  'sed',
  'stat',
  'ls',
  'file',
  'less',
  'more',
])

const ALLOWED_POLL_CMDS = new Set([
  ...NOOP_WAIT_CMDS,
  ...PROC_CHECK_CMDS,
  ...OUTPUT_PEEK_CMDS,
])

function isBenignFileRedirect(nodeText: string): boolean {
  const t = nodeText.trim()
  // Input redirects (`< file`) and fd duplications (`2>&1`) do not write files.
  if (t.startsWith('<') || /^\d*>&\d+$/.test(t)) return true
  // Redirecting stderr/stdout to /dev/null is standard on status peeks.
  return /^(?:\d*|&)>>?\s*\/dev\/null$/.test(t)
}

function walkBashForPoll(
  node: Node,
  acc: { argvs: string[][]; hasSideEffect: boolean },
): void {
  if (acc.hasSideEffect) return
  if (node.type === 'function_definition' || node.type === 'heredoc_redirect') {
    acc.hasSideEffect = true
    return
  }
  if (node.type === 'file_redirect') {
    if (!isBenignFileRedirect(node.text)) {
      acc.hasSideEffect = true
    }
    return
  }
  if (node.type === 'command') {
    const argv = extractCommandArguments(node)
    if (argv.length > 0) acc.argvs.push(argv)
  }
  for (const child of node.children) {
    walkBashForPoll(child, acc)
    if (acc.hasSideEffect) return
  }
}

function classifyBashPollCommand(
  command: string,
  ownedOutputPaths: Set<string>,
  ownedTaskIds: string[],
): PollTurnKind {
  const root = parseCommandRaw(command)
  if (!root) return 'none'
  const acc = { argvs: [] as string[][], hasSideEffect: false }
  walkBashForPoll(root, acc)
  if (acc.hasSideEffect || acc.argvs.length === 0) return 'none'

  let hasSleep = false
  let hasProcCheck = false
  let allNoopOrWait = true

  for (const argv of acc.argvs) {
    const name = argv[0]!
    if (!ALLOWED_POLL_CMDS.has(name)) return 'none'
    // In-place `sed -i` mutates files — never treat as a read-only peek.
    if (name === 'sed' && argv.some(a => a === '-i' || a.startsWith('-i'))) {
      return 'none'
    }
    if (name === 'sleep') hasSleep = true
    if (PROC_CHECK_CMDS.has(name)) hasProcCheck = true
    if (!NOOP_WAIT_CMDS.has(name)) allNoopOrWait = false
  }

  const touchesOwnedOutput =
    Array.from(ownedOutputPaths).some(p => command.includes(p)) ||
    ownedTaskIds.some(id => command.includes(id))

  if (touchesOwnedOutput) return 'output-poll'
  if (hasSleep || hasProcCheck || allNoopOrWait) return 'status-poll'
  // Repo searches (`grep`, `rg`, `cat`, `ls` on project files) are real work.
  return 'none'
}

function ownedTaskOutputPaths(ownedTasks: readonly TaskState[]): Set<string> {
  const paths = new Set<string>()
  for (const task of ownedTasks) {
    const candidates = [task.outputFile, getTaskOutputPath(task.id)]
    for (const p of candidates) {
      if (!p) continue
      paths.add(p)
      paths.add(resolvePath(p))
    }
  }
  return paths
}

/**
 * Classify a completed tool batch as a pure-poll turn (`'status-poll'` or
 * `'output-poll'`) or forward work (`'none'`). Every tool call in the batch
 * must be a poll/wait with no real progress; launching a background task,
 * editing/reading project files, stopping tasks, or starting a Monitor always
 * returns `'none'`.
 */
export function classifyPollTurn(
  toolUseBlocks: readonly DomainToolUseBlock[],
  ownedTasks: readonly TaskState[],
): PollTurnKind {
  if (ownedTasks.length === 0 || toolUseBlocks.length === 0) return 'none'

  const outputPaths = ownedTaskOutputPaths(ownedTasks)
  const taskIds = ownedTasks.map(t => t.id)
  let sawOutputPoll = false

  for (const block of toolUseBlocks) {
    if (block.name === BACKGROUND_TASK_LIST_TOOL_NAME) {
      continue
    }
    if (block.name === FILE_READ_TOOL_NAME) {
      const input = block.input as { file_path?: unknown } | undefined
      const filePath =
        typeof input?.file_path === 'string' ? input.file_path : ''
      if (
        !filePath ||
        (!outputPaths.has(filePath) && !outputPaths.has(resolvePath(filePath)))
      ) {
        return 'none'
      }
      sawOutputPoll = true
      continue
    }
    if (block.name === BASH_TOOL_NAME) {
      const input = block.input as
        | { command?: unknown; run_in_background?: unknown }
        | undefined
      if (input?.run_in_background === true) return 'none'
      const cmd = typeof input?.command === 'string' ? input.command : ''
      const kind = classifyBashPollCommand(cmd, outputPaths, taskIds)
      if (kind === 'none') return 'none'
      if (kind === 'output-poll') sawOutputPoll = true
      continue
    }
    return 'none'
  }

  return sawOutputPoll ? 'output-poll' : 'status-poll'
}

/** Backoff window for the Nth consecutive pure-poll turn (N >= POLL_BRAKE_THRESHOLD). */
export function computePollBrakeWindow(
  pollKind: 'status-poll' | 'output-poll',
  consecutivePollTurns: number,
): { floorMs: number; capMs: number } {
  const step = Math.max(0, consecutivePollTurns - POLL_BRAKE_THRESHOLD)
  if (pollKind === 'status-poll') {
    return {
      floorMs: 0,
      capMs: Math.min(
        POLL_BRAKE_STATUS_INITIAL_CAP_MS * 2 ** step,
        POLL_BRAKE_STATUS_MAX_CAP_MS,
      ),
    }
  }
  return {
    floorMs: Math.min(
      POLL_BRAKE_OUTPUT_INITIAL_FLOOR_MS * 3 ** step,
      POLL_BRAKE_OUTPUT_MAX_FLOOR_MS,
    ),
    capMs: Math.min(
      POLL_BRAKE_OUTPUT_INITIAL_CAP_MS * 2 ** step,
      POLL_BRAKE_OUTPUT_MAX_CAP_MS,
    ),
  }
}

async function defaultStatSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size
  } catch {
    return 0
  }
}

/**
 * Hold the tool loop between consecutive pure-poll turns until a task
 * notification/message arrives, all owned tasks leave `'running'`, the abort
 * signal fires, an owned output file grows past its floor (for output peeks),
 * or the backoff cap elapses.
 */
export async function waitForPollBrake(opts: {
  pollKind: 'status-poll' | 'output-poll'
  consecutivePollTurns: number
  ownedTasks: readonly TaskState[]
  abortSignal: AbortSignal
  hasWakeSignal: () => boolean
  getStillRunningCount: () => number
  floorMs?: number
  capMs?: number
  outputCheckIntervalMs?: number
  statSize?: (filePath: string) => Promise<number>
}): Promise<PollBrakeResult> {
  if (opts.abortSignal.aborted) return { wake: 'abort', waitedMs: 0 }
  if (opts.hasWakeSignal()) return { wake: 'signal', waitedMs: 0 }
  if (opts.getStillRunningCount() === 0) {
    return { wake: 'tasks-finished', waitedMs: 0 }
  }

  const startedAt = Date.now()
  const defaults = computePollBrakeWindow(
    opts.pollKind,
    opts.consecutivePollTurns,
  )
  const floorMs = opts.floorMs ?? defaults.floorMs
  const capMs = opts.capMs ?? defaults.capMs
  const checkIntervalMs =
    opts.outputCheckIntervalMs ?? POLL_BRAKE_OUTPUT_CHECK_INTERVAL_MS
  const statSize = opts.statSize ?? defaultStatSize

  // Snapshot output file sizes before starting the wait so output-poll turns
  // wake when a long-running process (e.g. a dev server) prints new lines.
  const watchedPaths: string[] = []
  const initialSizes = new Map<string, number>()
  if (opts.pollKind === 'output-poll') {
    for (const task of opts.ownedTasks) {
      const p = task.outputFile || getTaskOutputPath(task.id)
      if (p && !initialSizes.has(p)) {
        watchedPaths.push(p)
        initialSizes.set(p, 0)
      }
    }
    await Promise.all(
      watchedPaths.map(async p => {
        initialSizes.set(p, await statSize(p))
      }),
    )
    if (opts.abortSignal.aborted) {
      return { wake: 'abort', waitedMs: Date.now() - startedAt }
    }
    if (opts.hasWakeSignal()) {
      return { wake: 'signal', waitedMs: Date.now() - startedAt }
    }
    if (opts.getStillRunningCount() === 0) {
      return { wake: 'tasks-finished', waitedMs: Date.now() - startedAt }
    }
  }

  return new Promise(resolve => {
    let settled = false
    let floorTimer: ReturnType<typeof setTimeout> | undefined
    let growthInterval: ReturnType<typeof setInterval> | undefined

    const cleanup = () => {
      unsubscribe()
      clearTimeout(capTimer)
      if (floorTimer !== undefined) clearTimeout(floorTimer)
      if (growthInterval !== undefined) clearInterval(growthInterval)
      opts.abortSignal.removeEventListener('abort', onAbort)
    }

    const done = (wake: PollBrakeWake) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({ wake, waitedMs: Date.now() - startedAt })
    }

    const checkSignal = () => {
      if (opts.hasWakeSignal()) {
        done('signal')
      } else if (opts.getStillRunningCount() === 0) {
        done('tasks-finished')
      }
    }

    const checkOutputGrowth = () => {
      if (settled) return
      checkSignal()
      if (settled || watchedPaths.length === 0) return
      void Promise.all(
        watchedPaths.map(
          async p => (await statSize(p)) > (initialSizes.get(p) ?? 0),
        ),
      ).then(grewList => {
        if (!settled && grewList.some(Boolean)) {
          done('output-grew')
        }
      })
    }

    const onAbort = () => done('abort')
    const unsubscribe = subscribeToCommandQueue(checkSignal)
    const capTimer = setTimeout(() => done('timeout'), capMs)
    opts.abortSignal.addEventListener('abort', onAbort, { once: true })

    if (opts.pollKind === 'output-poll' && watchedPaths.length > 0) {
      floorTimer = setTimeout(() => {
        checkOutputGrowth()
        if (!settled) {
          growthInterval = setInterval(checkOutputGrowth, checkIntervalMs)
        }
      }, floorMs)
    }

    // Re-check once after subscribing in case a signal landed before subscribe.
    checkSignal()
  })
}
