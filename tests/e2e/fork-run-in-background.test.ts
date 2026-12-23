/**
 * Fork run_in_background E2E tests
 *
 * Forks honor run_in_background like every other agent type:
 *  - foreground (default): the fork's report is the Agent tool_result.
 *  - run_in_background: true: the tool_result is only a launch receipt; the
 *    report arrives later inside the task-notification reminder.
 */

import { describe, test as bunTest, expect, setDefaultTimeout } from 'bun:test'
setDefaultTimeout(120_000)
import type { RequestLogEntry } from '../helpers/mock-server'
import { textResponse, toolUseResponse } from '../helpers/fixture-builders'
import { forMain } from '../helpers/agent-routes'
import { waitForRequestCount } from '../helpers/mock-server-wait'
import { TASK_NOTIFICATION_REMINDER_TYPE } from '../../src/constants/xml.js'

// The unified envelope: task notifications ride <system-reminder> with the
// kind as the type attribute.
const TASK_NOTIFICATION_REMINDER = `<system-reminder type="${TASK_NOTIFICATION_REMINDER_TYPE}">`
import { TmuxSession, createLoggingTest, setupE2ESuite } from './tmux-helpers'

const test = createLoggingTest(bunTest)

const SETTINGS = {
  // The harness seeds backgroundTasksEnabled: false; the fork gate needs
  // background tasks on so run_in_background stays in the Agent schema.
  backgroundTasksEnabled: true,
  forkSubagentEnabled: true,
}

function getToolResults(
  log: RequestLogEntry[],
  requestIndex: number,
): Array<{ tool_use_id: string; content: unknown }> {
  const messages = log[requestIndex].body.messages as Array<{
    role: string
    content: unknown
  }>
  const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')
  if (!lastUserMsg || !Array.isArray(lastUserMsg.content)) return []
  return (lastUserMsg.content as Array<Record<string, unknown>>)
    .filter(c => c.type === 'tool_result')
    .map(c => ({
      tool_use_id: c.tool_use_id as string,
      content: c.content,
    }))
}

/** All user-message text (string blocks and nested text blocks) across the log. */
function collectUserText(log: RequestLogEntry[]): string {
  const out: string[] = []
  for (const entry of log) {
    const messages = entry.body.messages as Array<{
      role: string
      content: unknown
    }>
    for (const msg of messages) {
      if (msg.role !== 'user') continue
      if (typeof msg.content === 'string') {
        out.push(msg.content)
        continue
      }
      if (!Array.isArray(msg.content)) continue
      for (const block of msg.content as Array<Record<string, unknown>>) {
        if (block.type === 'text' && typeof block.text === 'string') {
          out.push(block.text)
        }
      }
    }
  }
  return out.join('\n\n')
}

function resultContentString(tr: { content: unknown } | undefined): string {
  if (!tr) return ''
  return typeof tr.content === 'string'
    ? tr.content
    : JSON.stringify(tr.content)
}

describe('Fork run_in_background', () => {
  const { server, startSession } = setupE2ESuite()
  let session: TmuxSession

  test('foreground fork reports through the tool_result, no notification', async () => {
    server.reset([
      // Turn 1: main → foreground fork.
      toolUseResponse([
        {
          name: 'Agent',
          input: {
            description: 'foreground fork',
            prompt: 'Reply with exactly: fg-fork-report',
            subagent_type: 'fork',
          },
        },
      ]),
      // The fork's own turn: report + explicit FinishRun (strict end_turn —
      // a text-only message would not end the run).
      toolUseResponse([{ name: 'FinishRun', input: {} }], 'fg-fork-report'),
      // Main's final turn, after receiving the report as the tool_result.
      textResponse('The fork reported fg-fork-report.'),
    ])

    session = await startSession({ settings: SETTINGS })
    await session.submitAndApprove('Fork something in the foreground', 30_000)

    const log = await waitForRequestCount(server, 3, {
      description: 'foreground fork round-trip',
    })

    // Request 1 is the fork's own request; request 2 is the main's follow-up
    // carrying the fork's report as the tool_result.
    const toolResults = getToolResults(log, 2)
    expect(toolResults.length).toBe(1)
    const content = resultContentString(toolResults[0])
    expect(content).toContain('fg-fork-report')
    expect(content).not.toContain('Async agent launched')
    // No launch receipt anywhere: it never ran in the background.
    expect(collectUserText(log)).not.toContain(TASK_NOTIFICATION_REMINDER)
  })

  test('backgrounded fork returns a launch receipt and reports via task-notification', async () => {
    server.reset([
      // Turn 1: main → backgrounded fork.
      toolUseResponse([
        {
          name: 'Agent',
          input: {
            description: 'bg fork',
            prompt: 'Reply with exactly: bg-fork-report',
            subagent_type: 'fork',
            run_in_background: true,
          },
        },
      ]),
      // The main's ack turn and the fork's own turn race. Route by request
      // body: the fork's directive wrapper ("You are a worker fork") rides in
      // the MESSAGE content, not the system prompt (the fork's system is the
      // generic agent prompt), so a system-phrase selector never matches and
      // the fork silently consumes a plain fixture. Main gets its own entry
      // regardless of arrival order.
      {
        selector: body =>
          JSON.stringify(body.messages ?? '').includes('worker fork'),
        response: toolUseResponse(
          [{ name: 'FinishRun', input: {} }],
          'bg-fork-report',
        ),
      },
      forMain(textResponse('bg-fork-report')),
      // The main's turn auto-fired by the fork's completion notification.
      textResponse('Acknowledged the notification.'),
    ])

    session = await startSession({ settings: SETTINGS })
    // Mock-backed flow: seconds, not 90 — a stall here means a fixture
    // mismatch (the SDK retries mock 500s), so fail fast instead of burning.
    await session.submitAndApprove('Fork something in the background', 30_000)

    const log = await waitForRequestCount(server, 4, {
      description: 'backgrounded fork launch + completion notification',
    })

    // The tool_result is only the launch receipt — not the report. Which
    // index carries it depends on whether the fork's own request or the
    // main's ack turn reaches the server first, so scan every request.
    const allToolResults = log.flatMap((_, i) => getToolResults(log, i))
    const receipt = allToolResults
      .map(resultContentString)
      .find(s => s.includes('Async agent launched'))
    expect(receipt).toBeDefined()
    expect(receipt!).not.toContain('bg-fork-report')

    // The report arrives inside the completion notification.
    const userText = collectUserText(log)
    expect(userText).toContain(TASK_NOTIFICATION_REMINDER)
    expect(userText).toContain('bg-fork-report')
  })
})
