/**
 * Shared AppState → WebTaskSummary mapping and task control helpers.
 *
 * Both attach runtimes (the REPL bridge and the headless bridge) own an
 * AppState, so the mapping lives here once rather than twice. Keep this
 * module free of React and of anything that renders.
 */
import { stat } from 'fs/promises'
import type { AppState } from '../state/AppStateStore.js'
import type { AgentId } from '../types/ids.js'
import type { Message } from '../types/message.js'
import type { TaskState } from '../tasks/types.js'
import { stopTask } from '../tasks/stopTask.js'
import {
  getAgentTranscript,
  getAgentTranscriptPath,
  mergeTranscriptMessages,
} from '../utils/sessionStorage.js'
import type { WebTaskSummary } from '../webui/protocol/attachSchemas.js'

/**
 * The main session registers itself as a `local_agent` task so the terminal's
 * panel can treat it uniformly. It is not a subagent, so the browser list
 * drops it — the same exclusion `isPanelAgentTask` makes in the TUI.
 */
function isWebVisibleTask(task: TaskState): boolean {
  return !(task.type === 'local_agent' && task.agentType === 'main-session')
}

export function findAgentName(
  appState: AppState,
  agentId: string,
): string | undefined {
  for (const [name, id] of appState.agentNameRegistry ?? []) {
    if (id === agentId) return name
  }
  return undefined
}

export function buildWebTaskSummary(
  task: TaskState,
  appState: AppState,
): WebTaskSummary {
  const summary: WebTaskSummary = {
    id: task.id,
    taskType: task.type,
    status: task.status,
    description: task.description,
    startTime: task.startTime,
    ...(task.endTime ? { endTime: task.endTime } : {}),
    ...(task.toolUseId ? { toolUseId: task.toolUseId } : {}),
  }
  if (task.type === 'local_bash') {
    if (task.command) summary.command = task.command
    if (task.interactive) summary.interactive = true
  }
  if (task.type === 'local_agent') {
    summary.agentType = task.agentType
    if (task.model) summary.model = task.model
    const name = findAgentName(appState, task.agentId)
    if (name) summary.name = name
    if (task.progress) {
      summary.toolUseCount = task.progress.toolUseCount
      summary.tokenCount = task.progress.tokenCount
    }
    const pending = task.pendingMessages?.length
    if (pending) summary.pendingCount = pending
  }
  if (task.type === 'local_bash' && task.result?.code !== undefined) {
    summary.exitCode = task.result.code
  }
  return summary
}

export function buildWebTaskSummaries(appState: AppState): WebTaskSummary[] {
  const tasks = appState.tasks ?? {}
  const out: WebTaskSummary[] = []
  for (const task of Object.values(tasks)) {
    if (isWebVisibleTask(task)) out.push(buildWebTaskSummary(task, appState))
  }
  // Newest first: the list reads like a timeline, and a long-running old
  // task must not push today's agents off the bottom of the panel.
  out.sort((a, b) => b.startTime - a.startTime)
  return out
}

export type TaskTranscriptMessages = {
  messages: readonly Message[]
}

const DISK_TRANSCRIPT_CACHE_LIMIT = 32
const diskTranscriptCache = new Map<
  string,
  { mtimeMs: number; size: number; messages: readonly Message[] }
>()

async function loadAgentTranscriptCached(
  agentId: AgentId,
): Promise<readonly Message[] | null> {
  let mtimeMs: number
  let size: number
  try {
    const info = await stat(getAgentTranscriptPath(agentId))
    mtimeMs = info.mtimeMs
    size = info.size
  } catch {
    return null
  }
  const cached = diskTranscriptCache.get(agentId)
  if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
    return cached.messages
  }
  const disk = await getAgentTranscript(agentId, {
    includePreCompactHistory: true,
  })
  if (!disk) return null
  diskTranscriptCache.set(agentId, {
    mtimeMs,
    size,
    messages: disk.messages,
  })
  if (diskTranscriptCache.size > DISK_TRANSCRIPT_CACHE_LIMIT) {
    const oldest = diskTranscriptCache.keys().next().value
    if (oldest !== undefined) diskTranscriptCache.delete(oldest)
  }
  return disk.messages
}

/**
 * The transcript behind one task.
 *
 * Running agents keep their chain in memory (streaming, no disk lag); once a
 * task is evicted the sidechain JSONL on disk is the only copy, which is why
 * this must work from disk too. Returns null for a task that has no
 * transcript (a shell, a monitor, or an agent that wrote nothing).
 */
export async function getTaskTranscriptMessages(
  appState: AppState,
  taskId: string,
): Promise<TaskTranscriptMessages | null> {
  const task = appState.tasks?.[taskId]
  if (!task) return null
  // `TaskState` has no remote_agent variant today: a remote agent's chain
  // lives in another process, and only its host would be able to read it.
  if (task.type !== 'local_agent') {
    return null
  }
  const live = task.messages ?? []
  // A classic drill-down bootstrap already merged the disk prefix into
  // task.messages; the live array is the complete chain, no disk read needed.
  if (task.diskLoaded && live.length > 0) {
    return { messages: live }
  }
  const disk = await loadAgentTranscriptCached(task.agentId as AgentId)
  return { messages: mergeTranscriptMessages(disk, live) }
}

/**
 * Stop a task through the same kill path the terminal uses
 * (`stopTask` → `Task.kill`), so notifications and cleanup are identical.
 * Throws `StopTaskError` (with a `code`) when the task cannot be stopped.
 *
 * The only caller is an attach runtime serving the browser's `kill_task`, so
 * the kill is always a user action and the notification says so.
 */
export function killAttachTask(
  taskId: string,
  context: {
    getAppState: () => AppState
    setAppState: (f: (prev: AppState) => AppState) => void
  },
): Promise<void> {
  return stopTask(taskId, context, { byUser: true }).then(() => undefined)
}
