import type { SessionListEntry } from '../../sessiond/sessionList.js'
import type { WebTaskSummary } from '../protocol/attachSchemas.js'
import type { WebTranscriptItem } from '../protocol/transcriptWire.js'
import type { ShellOutputState } from './components/TaskOutputView.js'

/**
 * What to do when the browser holds a session ID but no live process for it.
 *
 * `wait` matters as much as the other two: after a holder ends there is a gap in
 * which the poll reports no row at all, and treating that as `give-up` would
 * drop the session a moment before its replacement appears.
 */
export type FollowChoice =
  | { kind: 'attach'; processKey: string; sessionId: string }
  | { kind: 'give-up' }
  | { kind: 'wait' }

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function redirectAfterRestart(
  info: { publicUrl: string | null; localUrl: string | null },
  loc: { hostname: string; origin: string; replace(url: string): void },
): void {
  const target = LOOPBACK_HOSTS.has(loc.hostname)
    ? info.localUrl
    : info.publicUrl
  if (!target) return
  if (new URL(target).origin === loc.origin) return
  loc.replace(target)
}

/**
 * Picks the process that serves `sessionId` now.
 *
 * `goneKeys` is not optional bookkeeping. The session list is a poll behind, so
 * it still advertises a process that has already ended, and attaching to that
 * key answers `attach_failed` and delivers no snapshot.
 */
export function chooseFollowTarget(
  entries: readonly SessionListEntry[],
  sessionId: string,
  goneKeys: ReadonlySet<string>,
): FollowChoice {
  const rows = entries.filter(
    entry =>
      entry.sessionId === sessionId &&
      !(entry.processKey && goneKeys.has(entry.processKey)),
  )
  const next = rows.find(entry => entry.live && entry.processKey)
  if (next?.processKey) {
    return {
      kind: 'attach',
      processKey: next.processKey,
      sessionId: next.sessionId,
    }
  }
  return rows.some(entry => !entry.live)
    ? { kind: 'give-up' }
    : { kind: 'wait' }
}

export function pickAssistantSession(
  entries: readonly SessionListEntry[],
): SessionListEntry | undefined {
  return entries.find(
    entry =>
      entry.role === 'assistant' &&
      entry.live &&
      entry.attachable &&
      entry.processKey,
  )
}

export function resolveDefaultCwd(
  home: string,
  metaCwd: string | undefined,
  entries: readonly SessionListEntry[],
): string {
  return home || (metaCwd ?? entries.find(s => s.live && s.cwd)?.cwd ?? '')
}

export function collectKnownPaths(
  items: Map<string, WebTranscriptItem>,
): string[] {
  const paths = new Set<string>()
  for (const item of items.values()) {
    const input = item.toolInput as { file_path?: unknown; path?: unknown }
    const value = input?.file_path ?? input?.path
    if (typeof value === 'string') paths.add(value)
  }
  return [...paths]
}

export function getTaskViewKind(
  summary: WebTaskSummary | undefined,
): 'agent' | 'output' {
  return summary?.taskType === 'local_bash' ||
    summary?.taskType === 'monitor_mcp'
    ? 'output'
    : 'agent'
}

export function getInteractiveTaskIds(
  tasks: readonly WebTaskSummary[],
): string[] {
  return tasks.filter(task => task.interactive).map(task => task.id)
}

export function findFreshInteractiveTask(
  tasks: readonly WebTaskSummary[],
  seen: ReadonlySet<string>,
): string | undefined {
  return tasks.find(
    task =>
      task.interactive &&
      !seen.has(task.id) &&
      (task.status === 'running' || task.status === 'pending'),
  )?.id
}

export function getTaskViewerLabel(
  viewedTask: WebTaskSummary | undefined,
  viewedTaskId: string | null,
): string {
  return viewedTask
    ? viewedTask.name
      ? `${viewedTask.name} — ${viewedTask.description}`
      : viewedTask.description
    : (viewedTaskId ?? '')
}

export type PermissionTrayKind = 'question' | 'plan' | 'permission'

export function getPermissionTrayKind(toolName: string): PermissionTrayKind {
  if (toolName === 'AskUserQuestion') return 'question'
  if (toolName === 'ExitPlanMode') return 'plan'
  return 'permission'
}

export function applyTaskOutputEvent(
  prev: ShellOutputState | null,
  append: string,
  done: boolean,
): ShellOutputState | null {
  return prev
    ? {
        text: prev.text + append,
        done: prev.done || done,
        gone: prev.gone,
        loading: false,
      }
    : prev
}
