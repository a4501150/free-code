/**
 * E2E: Escape in a running subagent's transcript view interrupts ONLY the
 * agent's in-flight tool — the run survives (parks awaiting steering), the
 * parent is never notified of a kill, and a message typed into the view
 * steers the SAME run's next round.
 *
 * Before the fix, that Escape aborted the agent's whole run: the in-flight
 * tool was rejected, the run died, its owned background tasks were killed
 * by runAgent's finally block, and a <status>killed</status> notification
 * woke the parent, which burned a turn on recovery. The steering text
 * asserting alongside the interrupt marker in ONE agent request is the
 * run-survival signal: a killed-and-resumed agent would serve the marker
 * from its reloaded transcript too, but only after the parent was notified
 * first — 'was stopped' must never appear in any main request.
 */

import { describe, test as bunTest, expect, setDefaultTimeout } from 'bun:test'
import type { RequestLogEntry } from '../helpers/mock-server'
import {
  textResponse,
  thinkingResponse,
  toolUseResponse,
  withDelay,
} from '../helpers/fixture-builders'
import { forAgent, forMain } from '../helpers/agent-routes'
import {
  agentRequests,
  userTextBlob,
  waitForRequest,
} from '../helpers/mock-server-wait'
import {
  TmuxSession,
  createLoggingTest,
  setupE2ESuite,
  sleep,
} from './tmux-helpers'

setDefaultTimeout(180_000)

const test = createLoggingTest(bunTest)

// Foreground hold: the in-flight tool the test interrupts.
const AGENT_HOLD = 'sleep 90'
// Long enough that the hold is still running when the test reaches the view.
const AGENT_PROMPT = 'Hold a foreground sleep.'
const STEER_TEXT = 'stop holding and finish now'
const AGENT_REPORT = 'steered, done'

describe('subagent tool interrupt from the drill-down', () => {
  const { server, startSession } = setupE2ESuite()
  let session: TmuxSession | undefined

  test('Escape interrupts the in-flight tool, parks the run, steering resumes it', async () => {
    server.reset([
      // Main turn 1: background a bash of its own (keeps the footer
      // navigation shape identical to subagent-background-task-scope) and
      // spawn the probe agent in the background.
      forMain(
        toolUseResponse([
          {
            name: 'Bash',
            input: {
              command: 'sleep 300',
              description: 'parent hold server',
              run_in_background: true,
            },
          },
          {
            name: 'Agent',
            input: {
              description: 'interrupt probe agent',
              prompt: AGENT_PROMPT,
              run_in_background: true,
            },
          },
        ]),
      ),
      // Agent iteration 1: the foreground hold the test interrupts.
      forAgent(
        toolUseResponse([
          { name: 'Bash', input: { command: AGENT_HOLD, description: 'hold' } },
        ]),
      ),
      // Agent iteration 2 (post-interrupt steering round): the model obeys
      // the steering text and finishes.
      forAgent(
        toolUseResponse([{ name: 'FinishRun', input: {} }], AGENT_REPORT),
      ),
      // Main turn 1 ends; the completion notification's turn follows.
      forMain(textResponse('probe spawned, standing by')),
      forMain(textResponse('probe acknowledged')),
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

    // Wait for the footer's agent row before navigating — a fixed sleep
    // raced the row's registration under load, leaving the Down keys
    // navigating a list without the agent row (same fix as
    // subagent-background-task-scope), then give the shell-task state
    // machine a beat to register the agent's hold.
    await session.waitForText('local agent', 60_000)
    await sleep(1000)

    // Enter the agent's transcript view: footer task list → agent row →
    // open (same path as subagent-background-task-scope.test.ts).
    await session.sendKeys('Down')
    await session.sendKeys('Down')
    await session.sendKeys('Down')
    await session.sendKeys('Enter')
    await session.waitForText(AGENT_PROMPT, 60_000)

    // First Escape clears the retained footer selection (the prompt
    // container is not the keydown dispatch target while it is held).
    await session.sendSpecialKey('Escape')
    await sleep(500)
    // Second Escape reaches the prompt container in viewing-agent mode:
    // the agent is running and mid-round, so it interrupts the in-flight
    // hold (the run re-arms and parks) and the view stays up.
    await session.sendSpecialKey('Escape')
    await sleep(500)

    // The view stayed up (a kill would have completed the agent's task and
    // auto-exited the view).
    const pane = await session.capturePane()
    expect(pane).toContain(AGENT_PROMPT)

    // Steer the parked run from the view's composer: the message queues as
    // a pendingMessage and wakes the park.
    await session.sendLine(STEER_TEXT)

    // The parent must receive the agent's result — proving the run
    // completed normally after the interrupt.
    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes(AGENT_REPORT),
      {
        description: 'parent receives the steered agent result',
        timeoutMs: 90_000,
      },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)

    // The steering round: ONE agent request carries both the steering text
    // and the interrupt marker — the same run continued past the interrupt.
    const steeredReq = agentReqs.find(req =>
      userTextBlob(req).includes(STEER_TEXT),
    )
    expect(steeredReq).toBeDefined()
    expect(userTextBlob(steeredReq!)).toContain(
      '[Request interrupted by user for tool use]',
    )

    // The regression signal: no main request ever saw a killed notification
    // for the agent.
    const mainReqs = log.filter(req =>
      JSON.stringify(req.body.system ?? '').includes('interactive agent'),
    )
    expect(mainReqs.length).toBeGreaterThan(0)
    for (const req of mainReqs) {
      expect(userTextBlob(req)).not.toContain('was stopped')
    }
  })

  test('Escape interrupts an in-flight thinking API stream in a foreground subagent view', async () => {
    const THINKING_PROMPT = 'Think slowly on an API request.'
    const THINKING_STEER = 'skip thinking and answer now'
    const THINKING_REPORT = 'interrupted thinking, steered done'

    server.reset([
      // Main turn 1: spawn a FOREGROUND subagent (sync path — previously its
      // task.abortController was never wired into runAgent).
      forMain(
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'thinking interrupt agent',
              prompt: THINKING_PROMPT,
            },
          },
        ]),
      ),
      // Agent iteration 1: slow SSE stream dripping thinking events every 4s,
      // keeping the agent mid-API-request while the user enters its view and
      // presses Escape.
      forAgent(
        withDelay(
          thinkingResponse(
            'deep reasoning that takes a long time',
            'uninterrupted answer',
          ),
          4000,
        ),
      ),
      // Agent iteration 2 (post-interrupt steering round): reports and finishes.
      forAgent(textResponse(THINKING_REPORT)),
      // Main turn 2: receives the foreground subagent's steered report.
      forMain(textResponse('foreground steered result acknowledged')),
    ])

    session = await startSession({
      additionalArgs: ['--dangerously-skip-permissions'],
      readyText: 'bypass permissions on',
      settings: {
        backgroundTasksEnabled: true,
        skipDangerousModePermissionPrompt: true,
      },
    })

    await session.submitAndApprove('spawn the thinking probe agent', 30_000)

    // Wait for the foreground agent's API request to start and its footer row
    // to register.
    await waitForRequest(
      server,
      req =>
        agentRequests([req]).length === 1 &&
        userTextBlob(req).includes(THINKING_PROMPT),
      { description: 'foreground agent thinking request', timeoutMs: 60_000 },
    )
    await session.waitForText('↓ to manage', 60_000)
    await sleep(500)

    // Enter the foreground agent's transcript view via footer navigation.
    await session.sendKeys('Down')
    await session.sendKeys('Down')
    await session.sendKeys('Down')
    await session.sendKeys('Enter')
    await session.waitForText(THINKING_PROMPT, 60_000)

    // First Escape clears the retained footer selection; second Escape
    // interrupts the active thinking API stream and parks the run.
    await session.sendSpecialKey('Escape')
    await sleep(500)
    await session.sendSpecialKey('Escape')
    await sleep(1000)

    // The view stays open (the run parked rather than dying) and no fake API
    // error appeared.
    const pane = await session.capturePane()
    expect(pane).toContain(THINKING_PROMPT)
    expect(pane).not.toContain('Stream ended without receiving any events')

    // Steer the parked foreground agent from its view composer.
    await session.sendLine(THINKING_STEER)

    await waitForRequest(
      server,
      req =>
        JSON.stringify(req.body.system ?? '').includes('interactive agent') &&
        userTextBlob(req).includes(THINKING_REPORT),
      {
        description: 'parent receives steered foreground agent result',
        timeoutMs: 90_000,
      },
    )

    const log = server.getRequestLog()
    const agentReqs = agentRequests(log)
    const steeredReq = agentReqs.find(req =>
      userTextBlob(req).includes(THINKING_STEER),
    )
    expect(steeredReq).toBeDefined()
    expect(userTextBlob(steeredReq!)).toContain('[Request interrupted by user]')
    expect(userTextBlob(steeredReq!)).not.toContain(
      'Stream ended without receiving any events',
    )
  })
})
