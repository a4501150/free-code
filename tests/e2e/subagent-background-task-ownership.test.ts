/**
 * E2E: subagent background-task ownership + strict end_turn lifecycle.
 *
 *  1. Subagent tool pools include BackgroundTaskStop/BackgroundTaskList;
 *     a subagent's list is ownership-scoped (own tasks in full, others as
 *     read-only hint rows carrying the owner). Asserted on the agent
 *     request's tools[] and the tool result embedded in its next request.
 *  2. FinishRun gate: a FinishRun call while owning running tasks is gated
 *     (first strike — reminder round; the tasks stay alive), and only the
 *     second consecutive no-work FinishRun kills the tasks and completes the
 *     run.
 *  3. Immediate park: a text-only end while owning running tasks parks
 *     silently at t=0 (matching the main loop, zero bounce reminder), wakes
 *     on the owned task's completion notification, and ends cleanly.
 *  4. Cross-turn polling brake: consecutive pure-poll turns
 *     (BackgroundTaskList) while owning a running task hold until completion
 *     and deliver the task notification directly into the next turn.
 *
 * The stop tool's ownership rules (own/foreign/main) are covered by unit
 * tests (backgroundTaskToolOwnership.test.ts) — the static fixture harness
 * cannot round-trip a dynamically generated task ID back into a tool input.
 */

import { describe, test as bunTest, expect, setDefaultTimeout } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RequestLogEntry } from '../helpers/mock-server'
import { textResponse, toolUseResponse } from '../helpers/fixture-builders'
import { forAgent, forMain } from '../helpers/agent-routes'
import {
  agentRequests,
  userTextBlob,
  waitForRequest,
} from '../helpers/mock-server-wait'
import { TASK_NOTIFICATION_REMINDER_TYPE } from '../../src/constants/xml.js'
import { TmuxSession, createLoggingTest, setupE2ESuite } from './tmux-helpers'

// The unified envelope: task notifications ride <system-reminder> with the
// kind as the type attribute.
const TASK_NOTIFICATION_REMINDER = `<system-reminder type="${TASK_NOTIFICATION_REMINDER_TYPE}">`

setDefaultTimeout(180_000)

const test = createLoggingTest(bunTest)

const PARENT_SLEEP = 'sleep 300'
const AGENT_SLEEP = 'sleep 120'
const PARK_SLEEP = 'sleep 10'
const AGENT_DESC = 'agent dev server'
const PARENT_DESC = 'parent hold server'

describe('subagent background task ownership', () => {
  const { server, startSession } = setupE2ESuite()
  let session: TmuxSession | undefined

  test('agent pool carries the task tools; its list is ownership-scoped; FinishRun over owned tasks is gated', async () => {
    server.reset([
      // Main turn 1: background a bash of its own AND spawn the probe agent
      // (foreground, so the agent's requests route via forAgent).
      forMain(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: PARENT_SLEEP,
              description: PARENT_DESC,
              run_in_background: true,
            },
          },
          {
            name: 'Agent',
            input: {
              description: 'ownership probe agent',
              prompt: 'Background a sleep, then list background tasks.',
            },
          },
        ]),
      ),
      // Agent iteration 1: background its own bash.
      forAgent(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: AGENT_SLEEP,
              description: AGENT_DESC,
              run_in_background: true,
            },
          },
        ]),
      ),
      // Agent iteration 2: list — the tool result lands in iteration 3's
      // request body, which is what the scoping assertions read.
      forAgent(toolUseResponse([{ name: 'BackgroundTaskList', input: {} }])),
      // Agent iteration 3: FinishRun while the sleep is still running — gated
      // on the first strike with an owned-tasks reminder…
      forAgent(
        toolUseResponse([{ name: 'FinishRun', input: {} }], 'agent done'),
      ),
      // …and iteration 4 takes the gated round's second FinishRun: honored,
      // the owned sleep is killed and the run completes.
      forAgent(toolUseResponse([{ name: 'FinishRun', input: {} }])),
      // Main turn 2: acknowledge and end the turn.
      forMain(textResponse('probe finished')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the probe agent', 30_000)

    // Wait for the gated FinishRun round and then the parent's receipt.
    await waitForRequest(
      server,
      req =>
        agentRequests([req]).length === 1 &&
        userTextBlob(req).includes('was not carried out'),
      { description: 'gated FinishRun reminder round', timeoutMs: 60_000 },
    )
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes('agent done'),
      { description: 'parent receives the agent result', timeoutMs: 60_000 },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)

    // 1. The agent's requests carry the un-gated task tools and FinishRun.
    expect(agentReqs.length).toBeGreaterThan(0)
    for (const req of agentReqs) {
      const toolNames = ((req.body.tools ?? []) as Array<{ name?: string }>)
        .map(t => t.name)
        .filter(n => typeof n === 'string')
      expect(toolNames).toContain('BackgroundTaskList')
      expect(toolNames).toContain('BackgroundTaskStop')
      expect(toolNames).toContain('FinishRun')
    }

    // 2. The BackgroundTaskList result is scoped: own task in full, the
    // parent's task only as a hint row owned by the main session.
    const reqWithListResult = agentReqs.find(req =>
      userTextBlob(req).includes(AGENT_DESC),
    )
    expect(reqWithListResult).toBeDefined()
    const listBlob = userTextBlob(reqWithListResult!)
    expect(listBlob).toContain(AGENT_SLEEP)
    expect(listBlob).toContain(PARENT_DESC)
    expect(listBlob).toContain(PARENT_SLEEP)
    expect(listBlob).toContain('other_running_tasks')
    expect(listBlob).toContain('"owner":"main"')
    // A full own row would repeat the parent's description — the hint row is
    // the only place it may appear.
    expect(listBlob.match(new RegExp(PARENT_DESC, 'g'))?.length).toBe(1)

    // 3. The gated round: the first FinishRun over the still-running sleep
    // was returned with a reminder listing the task and stating the
    // second-strike contract, and the second FinishRun ended the run.
    const reqWithGate = agentReqs.find(req =>
      userTextBlob(req).includes('was not carried out'),
    )
    expect(reqWithGate).toBeDefined()
    const gateBlob = userTextBlob(reqWithGate!)
    expect(gateBlob).toContain(AGENT_DESC)
    expect(gateBlob).toContain('call FinishRun in the same message')
    // The parent's final request carries the agent's report.
    const mainReqs = log.filter(req =>
      JSON.stringify(req.body.system ?? '').includes('interactive agent'),
    )
    const lastMain = mainReqs.at(-1)
    expect(lastMain).toBeDefined()
    expect(userTextBlob(lastMain!)).toContain('agent done')
  })

  test('parked agent wakes on owned-task completion and ends cleanly with no t=0 bounce', async () => {
    server.reset([
      forMain(
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'park probe agent',
              prompt:
                'Background a short sleep, wait for it to finish, then report and end.',
            },
          },
        ]),
      ),
      // Agent iteration 1: background the sleep.
      forAgent(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: PARK_SLEEP,
              description: 'park probe sleep',
              run_in_background: true,
            },
          },
        ]),
      ),
      // Iteration 2: text-only end — parks immediately (no t=0 reminder bounce)
      // until the sleep's completion notification wakes the agent.
      forAgent(textResponse('waiting for it')),
      // Iteration 3 (wake round): the notification is delivered; the model
      // reports and ends.
      forAgent(
        toolUseResponse([{ name: 'FinishRun', input: {} }], 'done waiting'),
      ),
      // Main turn 2: acknowledge.
      forMain(textResponse('probe finished')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the park probe agent', 30_000)

    // The agent parks until the 10s sleep completes — wait for the wake
    // round (identified by the delivered task notification) and the parent's
    // receipt before asserting.
    await waitForRequest(
      server,
      req =>
        agentRequests([req]).length === 1 &&
        userTextBlob(req).includes(TASK_NOTIFICATION_REMINDER),
      { description: 'park wake round', timeoutMs: 60_000 },
    )
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes('done waiting'),
      {
        description: 'parent receives the parked agent result',
        timeoutMs: 60_000,
      },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)

    // Exactly 3 rounds: background launch, text-only park, and wake round
    // carrying the completion notification (no t=0 end-turn-reminder bounce).
    expect(agentReqs.length).toBe(3)
    const wakeReq = agentReqs.find(req =>
      userTextBlob(req).includes(TASK_NOTIFICATION_REMINDER),
    )
    expect(wakeReq).toBeDefined()
    const wakeBlob = userTextBlob(wakeReq!)
    expect(wakeBlob).not.toContain('end-turn-reminder')
    expect(wakeBlob).toContain(TASK_NOTIFICATION_REMINDER)

    // The run completed: the parent's final request carries the report.
    const mainReqs = log.filter(req =>
      JSON.stringify(req.body.system ?? '').includes('interactive agent'),
    )
    const lastMain = mainReqs.at(-1)
    expect(lastMain).toBeDefined()
    expect(userTextBlob(lastMain!)).toContain('done waiting')
  })

  test('park-wake notification persists to the sidechain transcript', async () => {
    // Regression (round-boundary attachment drop): every attachment the
    // subagent's query() yielded — drained task notifications included —
    // was shown in the live view but never recorded and never carried
    // into the next round, so the model's own completion notifications
    // evaporated at each round boundary and the subagent's JSONL held
    // none of them.
    server.reset([
      forMain(
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'persist probe agent',
              prompt:
                'Background a short sleep, wait for it to finish, then report and end.',
            },
          },
        ]),
      ),
      // Agent iteration 1: background the sleep.
      forAgent(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: PARK_SLEEP,
              description: 'persist probe sleep',
              run_in_background: true,
            },
          },
        ]),
      ),
      // Iteration 2: text-only end — parks immediately.
      forAgent(textResponse('waiting for it')),
      // Iteration 3 (wake round): notification delivered; report and end.
      forAgent(
        toolUseResponse([{ name: 'FinishRun', input: {} }], 'done waiting'),
      ),
      // Main turn 2: acknowledge.
      forMain(textResponse('probe finished')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the persist probe agent', 30_000)
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes('done waiting'),
      {
        description: 'parent receives the parked agent result',
        timeoutMs: 60_000,
      },
    )

    // The sleep's completion notification must be IN the subagent's
    // sidechain JSONL on disk — recorded at the park wake, not merely
    // surfaced live and dropped. Scoped by this agent's unique prompt text
    // so a leftover file from another run can't satisfy the assertion.
    const configDir = session.configDirPath
    expect(configDir).not.toBeNull()
    const projectsDir = join(configDir!, 'projects')
    const agentJsonls: string[] = []
    for (const projectKey of readdirSync(projectsDir)) {
      const projectDir = join(projectsDir, projectKey)
      for (const entry of readdirSync(projectDir)) {
        const subagentsDir = join(projectDir, entry, 'subagents')
        if (!existsSync(subagentsDir)) continue
        agentJsonls.push(
          ...readdirSync(subagentsDir)
            .filter(f => f.endsWith('.jsonl'))
            .map(f => join(subagentsDir, f)),
        )
      }
    }
    expect(agentJsonls.length).toBeGreaterThan(0)
    const persisted = agentJsonls.find(f => {
      const text = readFileSync(f, 'utf8')
      return (
        text.includes('persist probe sleep') &&
        // The JSONL escapes quotes, so match the type attribute tolerantly.
        /system-reminder type=\\?"task_notification/.test(text)
      )
    })
    expect(persisted).toBeDefined()
  })

  test('post-wake implicit end parks silently — no second owned-tasks reminder', async () => {
    // Regression: parkAndAwaitWake used to reset remindedAboutOwnedTasks on
    // every meaningful wake, so an agent that answered the first reminder
    // and kept ending text-only after each notification was re-nagged per
    // wake — the repeated "still owning" rounds pushed models back into
    // polling/no-op busy-waits. The reminder gate must fire once per run.
    server.reset([
      forMain(
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'double park probe agent',
              prompt:
                'Background two sleeps, wait for both to finish, then report and end.',
            },
          },
        ]),
      ),
      // Agent iteration 1: background BOTH sleeps in one response.
      forAgent(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: 'sleep 4',
              description: 'short park sleep',
              run_in_background: true,
            },
          },
          {
            name: 'Bash',
            input: {
              command: 'sleep 15',
              description: 'long park sleep',
              run_in_background: true,
            },
          },
        ]),
      ),
      // Iteration 2: text-only end — parks silently immediately.
      forAgent(textResponse('waiting for both')),
      // Iteration 3 (wake round 1, short sleep done): text-only end again —
      // re-parks silently until the long sleep finishes.
      forAgent(textResponse('short one done, still waiting for the long one')),
      // Iteration 4 (wake round 2, long sleep done): both tasks finished,
      // so the single FinishRun is honored (zero owned tasks).
      forAgent(
        toolUseResponse([{ name: 'FinishRun', input: {} }], 'both done'),
      ),
      // Main turn 2: acknowledge.
      forMain(textResponse('probe finished')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the double park probe agent', 30_000)

    // Wait for the first wake (short sleep ~4s) and the parent's receipt
    // (after the long sleep ~15s) before asserting — notification-driven.
    await waitForRequest(
      server,
      req =>
        agentRequests([req]).length === 1 &&
        userTextBlob(req).includes(TASK_NOTIFICATION_REMINDER),
      { description: 'first park wake round', timeoutMs: 60_000 },
    )
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes('both done'),
      {
        description: 'parent receives the parked agent result',
        timeoutMs: 60_000,
      },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)

    // Two wake rounds deliver one task-notification each.
    const wakeReqs = agentReqs.filter(req =>
      userTextBlob(req).includes(TASK_NOTIFICATION_REMINDER),
    )
    expect(wakeReqs.length).toBe(2)

    // Neither park emitted an owned-tasks bounce reminder.
    const lastAgentReq = agentReqs.at(-1)
    expect(lastAgentReq).toBeDefined()
    expect(userTextBlob(lastAgentReq!)).not.toContain('end-turn-reminder')
  })

  test('cross-turn polling brake holds consecutive BackgroundTaskList polls until owned task completes', async () => {
    server.reset([
      forMain(
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'poll brake probe agent',
              prompt: 'Background a short sleep and wait for it to finish.',
            },
          },
        ]),
      ),
      // Agent iteration 1: background a 6s sleep.
      forAgent(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: 'sleep 6',
              description: 'poll brake sleep',
              run_in_background: true,
            },
          },
        ]),
      ),
      // Iteration 2: poll #1 — allowed immediately while the sleep runs.
      forAgent(toolUseResponse([{ name: 'BackgroundTaskList', input: {} }])),
      // Iteration 3: poll #2 — brake holds until sleep 6 finishes and drains
      // the completion notification directly into iteration 4.
      forAgent(toolUseResponse([{ name: 'BackgroundTaskList', input: {} }])),
      // Iteration 4: notification landed — report and complete implicitly.
      forAgent(textResponse('poll brake delivered completion')),
      // Main turn 2: acknowledge.
      forMain(textResponse('probe finished')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the poll brake probe agent', 30_000)
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes('poll brake delivered completion'),
      {
        description: 'parent receives the poll-brake agent result',
        timeoutMs: 60_000,
      },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)
    expect(agentReqs.length).toBe(4)
    const lastAgentReq = agentReqs.at(-1)!
    expect(userTextBlob(lastAgentReq)).toContain(TASK_NOTIFICATION_REMINDER)
    expect(userTextBlob(lastAgentReq)).toContain('poll brake sleep')
  })

  test('text-only end with no owned tasks completes the run — no reminder, no FinishRun', async () => {
    // Implicit completion: a text-only end with the queue drained and no
    // running owned tasks COMPLETES the run, the final text being the
    // delivered result. The old strict end_turn model answered such an end
    // with an end-turn reminder (and force-completed after repeats) — the
    // reminder loop that pushed models into no-op busy-waits.
    server.reset([
      forMain(
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'implicit completion probe agent',
              prompt: 'Run one quick command, then report and finish.',
            },
          },
        ]),
      ),
      // Agent iteration 1: one quick foreground command.
      forAgent(
        toolUseResponse([
          {
            name: 'Bash',
            input: { command: 'echo probe', description: 'quick probe' },
          },
        ]),
      ),
      // Iteration 2 (tool-result round): text-only end — nothing running,
      // queue empty: the run completes on this turn.
      forAgent(textResponse('probe ran clean, nothing to flag')),
      // Main turn 2: acknowledge.
      forMain(textResponse('probe finished')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the implicit probe agent', 30_000)
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes('probe ran clean'),
      {
        description: 'parent receives the implicit-end result',
        timeoutMs: 60_000,
      },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)
    // Exactly two agent rounds: the tool round and the text-only end. A
    // reminder round (old behavior) would have produced a third.
    expect(agentReqs.length).toBe(2)
    // No end-turn reminder was ever delivered.
    for (const req of agentReqs) {
      expect(userTextBlob(req)).not.toContain('end-turn-reminder')
    }
  })
})
