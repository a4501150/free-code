/**
 * The agent kill path, in a react-free module so process hosts that must
 * not pull react (sessiond) can kill agents on cancel — the same helpers
 * the interactive chat:killAgents gesture uses.
 */
import type { SetAppState } from '../../Task.js'
import { evictTaskOutput } from '../../utils/task/diskOutput.js'
import { PANEL_GRACE_MS, updateTaskState } from '../../utils/task/framework.js'
import type { TaskState } from '../types.js'
import type { LocalAgentTaskState } from './LocalAgentTask.js'

export function killAsyncAgent(taskId: string, setAppState: SetAppState): void {
  let killed = false
  updateTaskState<LocalAgentTaskState>(taskId, setAppState, task => {
    if (task.status !== 'running') {
      return task
    }
    killed = true
    task.abortController?.abort()
    task.unregisterCleanup?.()
    return {
      ...task,
      status: 'killed',
      endTime: Date.now(),
      evictAfter: task.retain ? undefined : Date.now() + PANEL_GRACE_MS,
      abortController: undefined,
      unregisterCleanup: undefined,
      selectedAgent: undefined,
      parked: undefined,
    }
  })
  if (killed) {
    void evictTaskOutput(taskId)
  }
}

export function killAllRunningAgentTasks(
  tasks: Record<string, TaskState>,
  setAppState: SetAppState,
): void {
  for (const [taskId, task] of Object.entries(tasks)) {
    if (task.type === 'local_agent' && task.status === 'running') {
      killAsyncAgent(taskId, setAppState)
    }
  }
}

/**
 * Mark a task as notified without enqueueing a notification.
 * Used by chat:killAgents bulk kill to suppress per-agent async notifications
 * when a single aggregate message is sent instead.
 */
export function markAgentsNotified(
  taskId: string,
  setAppState: SetAppState,
): void {
  updateTaskState<LocalAgentTaskState>(taskId, setAppState, task => {
    if (task.notified) {
      return task
    }
    return {
      ...task,
      notified: true,
    }
  })
}
