import { describe, expect, test } from 'bun:test'
import type { DomainToolUseBlock } from '../../src/types/domain.js'
import type { TaskState } from '../../src/tasks/types.js'
import {
  classifyPollTurn,
  computePollBrakeWindow,
  POLL_BRAKE_OUTPUT_INITIAL_CAP_MS,
  POLL_BRAKE_OUTPUT_INITIAL_FLOOR_MS,
  POLL_BRAKE_OUTPUT_MAX_CAP_MS,
  POLL_BRAKE_OUTPUT_MAX_FLOOR_MS,
  POLL_BRAKE_STATUS_INITIAL_CAP_MS,
  POLL_BRAKE_STATUS_MAX_CAP_MS,
  waitForPollBrake,
} from '../../src/utils/task/pollBrake.js'
import {
  clearCommandQueue,
  enqueuePendingNotification,
} from '../../src/utils/messageQueueManager.js'

const TASK_ID = 'b9polltest1'
const OUTPUT_FILE = '/tmp/claude-tasks/b9polltest1.output'

const OWNED_TASK = {
  id: TASK_ID,
  type: 'local_bash',
  status: 'running',
  description: 'cargo test',
  command: 'cargo test',
  outputFile: OUTPUT_FILE,
} as unknown as TaskState

function toolUse(
  name: string,
  input: Record<string, unknown>,
): DomainToolUseBlock {
  return { type: 'tool_use', id: `tu_${name}`, name, input }
}

describe('classifyPollTurn', () => {
  test('returns none when no owned running tasks or no tool blocks', () => {
    expect(classifyPollTurn([toolUse('BackgroundTaskList', {})], [])).toBe(
      'none',
    )
    expect(classifyPollTurn([], [OWNED_TASK])).toBe('none')
  })

  test('detects BackgroundTaskList as status-poll', () => {
    expect(
      classifyPollTurn([toolUse('BackgroundTaskList', {})], [OWNED_TASK]),
    ).toBe('status-poll')
  })

  test('detects Read on owned task output file as output-poll, but not project files', () => {
    expect(
      classifyPollTurn(
        [toolUse('Read', { file_path: OUTPUT_FILE })],
        [OWNED_TASK],
      ),
    ).toBe('output-poll')
    expect(
      classifyPollTurn(
        [toolUse('Read', { file_path: '/Users/dev/project/src/index.ts' })],
        [OWNED_TASK],
      ),
    ).toBe('none')
  })

  test('detects Bash short sleeps, process checks, and no-ops as status-poll', () => {
    for (const command of [
      'sleep 5',
      'sleep 10',
      'true',
      ':',
      'echo waiting',
      'ps aux | grep cargo',
      'pgrep -f cargo',
    ]) {
      expect(
        classifyPollTurn([toolUse('Bash', { command })], [OWNED_TASK]),
      ).toBe('status-poll')
    }
  })

  test('detects Bash output-file peeks as output-poll (including with sleep or 2>/dev/null)', () => {
    for (const command of [
      `tail -n 20 ${OUTPUT_FILE}`,
      `sleep 5 && tail -n 20 ${OUTPUT_FILE}`,
      `cat ${OUTPUT_FILE} | tail -n 10`,
      `wc -l ${OUTPUT_FILE} 2>/dev/null || true`,
      `grep -i error ${OUTPUT_FILE} 2>&1`,
      `ls -lh ${OUTPUT_FILE}`,
    ]) {
      expect(
        classifyPollTurn([toolUse('Bash', { command })], [OWNED_TASK]),
      ).toBe('output-poll')
    }
  })

  test('never flags real work, repo searches, file writes, or launching background tasks', () => {
    for (const block of [
      toolUse('Bash', { command: 'sleep 60', run_in_background: true }),
      toolUse('Bash', { command: 'grep -n foo src/app.ts' }),
      toolUse('Bash', { command: 'cat README.md' }),
      toolUse('Bash', { command: 'ls -la src/' }),
      toolUse('Bash', { command: 'echo hi > notes.txt' }),
      toolUse('Bash', { command: `sed -i 's/a/b/' ${OUTPUT_FILE}` }),
      toolUse('Bash', { command: 'curl -s http://localhost:3000/health' }),
      toolUse('Bash', { command: 'git status' }),
      toolUse('Edit', { file_path: '/src/a.ts' }),
      toolUse('BackgroundTaskStop', { task_id: TASK_ID }),
      toolUse('Monitor', { command: `tail -f ${OUTPUT_FILE}` }),
      toolUse('FinishRun', {}),
    ]) {
      expect(classifyPollTurn([block], [OWNED_TASK])).toBe('none')
    }
  })

  test('mixed batch: poll + forward work is none; status-poll + output-poll is output-poll', () => {
    expect(
      classifyPollTurn(
        [
          toolUse('BackgroundTaskList', {}),
          toolUse('Read', { file_path: '/src/app.ts' }),
        ],
        [OWNED_TASK],
      ),
    ).toBe('none')
    expect(
      classifyPollTurn(
        [
          toolUse('BackgroundTaskList', {}),
          toolUse('Read', { file_path: OUTPUT_FILE }),
        ],
        [OWNED_TASK],
      ),
    ).toBe('output-poll')
  })
})

describe('computePollBrakeWindow', () => {
  test('escalates status-poll cap and clamps at max', () => {
    expect(computePollBrakeWindow('status-poll', 2)).toEqual({
      floorMs: 0,
      capMs: POLL_BRAKE_STATUS_INITIAL_CAP_MS,
    })
    expect(computePollBrakeWindow('status-poll', 3).capMs).toBe(
      POLL_BRAKE_STATUS_INITIAL_CAP_MS * 2,
    )
    expect(computePollBrakeWindow('status-poll', 10).capMs).toBe(
      POLL_BRAKE_STATUS_MAX_CAP_MS,
    )
  })

  test('escalates output-poll floor and cap and clamps at max', () => {
    expect(computePollBrakeWindow('output-poll', 2)).toEqual({
      floorMs: POLL_BRAKE_OUTPUT_INITIAL_FLOOR_MS,
      capMs: POLL_BRAKE_OUTPUT_INITIAL_CAP_MS,
    })
    expect(computePollBrakeWindow('output-poll', 3).floorMs).toBe(
      POLL_BRAKE_OUTPUT_INITIAL_FLOOR_MS * 3,
    )
    expect(computePollBrakeWindow('output-poll', 10)).toEqual({
      floorMs: POLL_BRAKE_OUTPUT_MAX_FLOOR_MS,
      capMs: POLL_BRAKE_OUTPUT_MAX_CAP_MS,
    })
  })
})

describe('waitForPollBrake', () => {
  test('wakes immediately when a command is enqueued', async () => {
    clearCommandQueue()
    let hasSignal = false
    const p = waitForPollBrake({
      pollKind: 'status-poll',
      consecutivePollTurns: 2,
      ownedTasks: [OWNED_TASK],
      abortSignal: new AbortController().signal,
      hasWakeSignal: () => hasSignal,
      getStillRunningCount: () => 1,
      capMs: 5000,
    })
    setTimeout(() => {
      hasSignal = true
      enqueuePendingNotification({
        value: 'done',
        mode: 'task-notification',
        priority: 'next',
      })
    }, 30)
    const res = await p
    expect(res.wake).toBe('signal')
    expect(res.waitedMs).toBeLessThan(1000)
    clearCommandQueue()
  })

  test('wakes immediately on abort', async () => {
    const controller = new AbortController()
    const p = waitForPollBrake({
      pollKind: 'status-poll',
      consecutivePollTurns: 2,
      ownedTasks: [OWNED_TASK],
      abortSignal: controller.signal,
      hasWakeSignal: () => false,
      getStillRunningCount: () => 1,
      capMs: 5000,
    })
    controller.abort()
    const res = await p
    expect(res.wake).toBe('abort')
  })

  test('wakes immediately when owned tasks are already no longer running', async () => {
    const res = await waitForPollBrake({
      pollKind: 'status-poll',
      consecutivePollTurns: 2,
      ownedTasks: [OWNED_TASK],
      abortSignal: new AbortController().signal,
      hasWakeSignal: () => false,
      getStillRunningCount: () => 0,
      capMs: 5000,
    })
    expect(res.wake).toBe('tasks-finished')
    expect(res.waitedMs).toBe(0)
  })

  test('output-poll wakes on output-grew after floorMs', async () => {
    let size = 100
    setTimeout(() => {
      size = 250
    }, 20)
    const res = await waitForPollBrake({
      pollKind: 'output-poll',
      consecutivePollTurns: 2,
      ownedTasks: [OWNED_TASK],
      abortSignal: new AbortController().signal,
      hasWakeSignal: () => false,
      getStillRunningCount: () => 1,
      floorMs: 60,
      capMs: 5000,
      outputCheckIntervalMs: 20,
      statSize: async () => size,
    })
    expect(res.wake).toBe('output-grew')
    expect(res.waitedMs).toBeGreaterThanOrEqual(50)
  })

  test('status-poll resolves timeout when capMs elapses with no signal', async () => {
    const res = await waitForPollBrake({
      pollKind: 'status-poll',
      consecutivePollTurns: 2,
      ownedTasks: [OWNED_TASK],
      abortSignal: new AbortController().signal,
      hasWakeSignal: () => false,
      getStillRunningCount: () => 1,
      capMs: 40,
    })
    expect(res.wake).toBe('timeout')
  })
})
