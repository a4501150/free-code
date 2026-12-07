/**
 * Injected-context visibility E2E.
 *
 * `showInjectedContext` (default true) surfaces model-facing context the user
 * never used to see. Two things are worth an E2E:
 *
 * 1. The rows are collapsed and expand on a real mouse click. Click-to-expand
 *    only exists in the alternate screen (src/ink/ink.tsx:1455), so this can't
 *    be covered by a unit render.
 * 2. Turning the setting on must not change a single byte of the request:
 *    the transcript row renders the persisted user_context_snapshot
 *    attachment as-is, and the request materializes its bytes separately
 *    (insertUserContextFromSnapshot), so the display setting can never shift
 *    the cached prefix or the attribution fingerprint over the first user
 *    message.
 */

import { describe, test as bunTest, expect, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { textResponse, toolUseResponse } from '../helpers/fixture-builders'
import { waitForRequestCount } from '../helpers/mock-server-wait'
import {
  TmuxSession,
  sleep,
  createLoggingTest,
  findTextCell,
  setupE2ESuite,
} from './tmux-helpers'

setDefaultTimeout(180_000)

const test = createLoggingTest(bunTest)

/** One background bash that completes, then the drained notification turn. */
function backgroundBashResponses() {
  return [
    toolUseResponse([
      {
        name: 'Bash',
        input: {
          command: 'echo hello',
          description: 'greeter',
          run_in_background: true,
        },
      },
    ]),
    textResponse('Started in background.'),
    textResponse('Acknowledged.'),
  ]
}

// The harness seeds backgroundTasksEnabled: false, which strips
// run_in_background from the Bash schema; opt back in via settings.
const BACKGROUND_TASK_SETTINGS = { backgroundTasksEnabled: true }

describe('Injected context visibility', () => {
  const { server, startSession } = setupE2ESuite()
  let session: TmuxSession

  test('task notification is collapsed and expands to full detail on click', async () => {
    server.reset(backgroundBashResponses())

    session = await startSession({
      settings: {
        ...BACKGROUND_TASK_SETTINGS,
        permissions: { allow: ['Bash'] },
      },
    })

    await session.submitAndApprove('Run a quick task in the background')
    await session.waitForText('Acknowledged.', 20_000)

    // The summary line is the collapsed form — unchanged from before the
    // feature, so the default transcript looks the same.
    const collapsed = await session.waitForScreen(
      s => s.includes('Background command "greeter" completed'),
      {
        timeoutMs: 15_000,
        intervalMs: 250,
        description: 'collapsed background task notification row',
        currentPaneOnly: true,
      },
    )
    expect(collapsed).not.toContain('<task-id>')

    const cell = findTextCell(
      collapsed,
      'Background command "greeter" completed',
    )
    expect(cell).not.toBeNull()
    await session.sendMouseClick(cell!.col, cell!.row)

    // Expanding reveals the notification's own fields, which previously never
    // reached the UI at all.
    await session.waitForScreen(s => s.includes('<task-id>'), {
      timeoutMs: 10_000,
      intervalMs: 250,
      description: 'expanded task notification detail',
      currentPaneOnly: true,
    })
  })

  test('the session-context snapshot is a labelled reminder row', async () => {
    server.reset([textResponse('Hi.')])

    const cwd = mkdtempSync(join(tmpdir(), 'injected-context-cwd-'))
    writeFileSync(
      join(cwd, 'CLAUDE.md'),
      '# Project rules\nDISTINCTIVE_CLAUDE_MD_MARKER\n',
    )

    session = await startSession({
      cwd,
      additionalEnv: {
        // The request-path builders return early under NODE_ENV=test, and
        // the harness disables CLAUDE.md by default; the row exists to show
        // what those would send, so both have to be on for this test.
        NODE_ENV: 'development',
      },
      settings: { claudeMdEnabled: true },
    })
    await session.submitAndWaitForResponse('hello')

    // Labelled by its carrier type like every other reminder row.
    const pane = await session.waitForScreen(
      s => s.includes('user_context_snapshot'),
      {
        timeoutMs: 20_000,
        intervalMs: 250,
        description: 'collapsed session-context row',
        currentPaneOnly: true,
      },
    )
    expect(pane).not.toContain('DISTINCTIVE_CLAUDE_MD_MARKER')

    const cell = findTextCell(pane, 'user_context_snapshot')
    expect(cell).not.toBeNull()
    await session.sendMouseClick(cell!.col, cell!.row)

    await session.waitForScreen(
      s => s.includes('DISTINCTIVE_CLAUDE_MD_MARKER'),
      {
        timeoutMs: 10_000,
        intervalMs: 250,
        description: 'expanded session-context body',
        currentPaneOnly: true,
      },
    )
  })

  test('with the setting off the row stays summary-only', async () => {
    server.reset(backgroundBashResponses())

    session = await startSession({
      settings: {
        ...BACKGROUND_TASK_SETTINGS,
        permissions: { allow: ['Bash'] },
        showInjectedContext: false,
      },
    })

    await session.submitAndApprove('Run a quick task in the background')
    await session.waitForText('Acknowledged.', 20_000)

    const pane = await session.waitForScreen(
      s => s.includes('Background command "greeter" completed'),
      {
        timeoutMs: 15_000,
        intervalMs: 250,
        description: 'background task notification row',
        currentPaneOnly: true,
      },
    )

    const cell = findTextCell(pane, 'Background command "greeter" completed')
    expect(cell).not.toBeNull()
    await session.sendMouseClick(cell!.col, cell!.row)
    await sleep(1500)

    // Not clickable with the setting off, so no detail appears.
    const after = await session.capturePane()
    expect(after).not.toContain('<task-id>')
  })

  test('injected rows and a wrapped prompt share one grid', async () => {
    server.reset([textResponse('Done.')])

    session = await startSession({ width: 70 })

    await session.submitAndWaitForResponse(
      'why I see lots of `Request URL https://example.com/translations/en.json Request Method GET Status Code 404 Not Found`',
    )

    const lines = (await session.capturePaneWithHistory()).split('\n')

    // The pointer sits in its own gutter, so a prompt that wraps keeps every
    // line at the first line's indent instead of falling back to column 0.
    const promptIdx = lines.findIndex(l => l.startsWith('\u276f why I see'))
    expect(promptIdx).toBeGreaterThan(-1)
    const wrapped: string[] = []
    for (let i = promptIdx + 1; i < lines.length; i++) {
      if (lines[i]!.trim() === '') break
      wrapped.push(lines[i]!)
    }
    expect(wrapped.length).toBeGreaterThan(0)
    for (const line of wrapped) {
      expect(line.startsWith('  ')).toBe(true)
    }

    // A session opens with several reminders. They read as one block: no
    // blank lines inside the run. The session-context snapshot is announced
    // with the first request, so its row sits below the user message, out of
    // the opening run — the same position the model reads it in.
    const reminderIdxs = lines
      .map((l, i) => (l.includes('\u25b8 System reminder') ? i : -1))
      .filter(i => i !== -1)
    expect(reminderIdxs.length).toBeGreaterThanOrEqual(2)
    expect(reminderIdxs[1]).toBe(reminderIdxs[0]! + 1)
    const snapshotIdx = lines.findIndex(l =>
      l.includes('user_context_snapshot'),
    )
    expect(snapshotIdx).toBeGreaterThan(promptIdx)
  })

  test('toggling the setting does not change the request body', async () => {
    async function wireMessages(showInjectedContext: boolean): Promise<string> {
      server.reset([textResponse('Done.')])
      const s = await startSession({
        settings: { showInjectedContext },
      })
      await s.sendLine('hello there')
      // Wait on the request itself, not the prompt: waitForPrompt matches
      // the already-idle prompt if the CLI hasn't consumed the input yet,
      // which it hasn't under full-suite load.
      const log = await waitForRequestCount(server, 1, {
        timeoutMs: 30_000,
        description: 'the turn request for the wire comparison',
      })
      // MCP connect timing is per-session noise: the mcp_instructions_delta
      // / mcp_tools_delta announces ride whichever request follows the
      // connection, so under load one session's first request carries them
      // and the other's does not (observed in the full-suite run). The
      // announcements are stateless-scan carriers, not turn content, and
      // this comparison is about the display setting — drop MCP-bearing
      // system-reminder blocks from both sides.
      const messages = log[0]!.body.messages as Array<{
        content: Array<{ text?: string }>
      }>
      const serialized = JSON.stringify(
        messages.map(m => ({
          ...m,
          content: Array.isArray(m.content)
            ? m.content.filter(
                block =>
                  !(
                    typeof block.text === 'string' &&
                    block.text.includes('<system-reminder>') &&
                    block.text.includes('MCP')
                  ),
              )
            : m.content,
        })),
      )
      // Each session gets its own mkdtemp config dir and cwd, and both paths
      // appear inside the skills/keybindings reminder — both literally and
      // dashified as the project key of the tool-catalog manifest path. The
      // scratchpad path in the user context additionally carries a
      // per-session UUID. Normalize all that per-session noise so the
      // comparison is about the setting only.
      // dashified = the tool-catalog project key form: every non-alphanumeric
      // character of the path becomes a dash.
      const dashify = (p: string) => p.replace(/[^a-zA-Z0-9]/g, '-')
      return serialized
        .split(s.configDirPath ?? '\u0000')
        .join('<CONFIG_DIR>')
        .split(dashify(s.configDirPath ?? '\u0000'))
        .join('<CONFIG_DIR_KEY>')
        .split(s.cwd)
        .join('<CWD>')
        .split(dashify(s.cwd))
        .join('<CWD_KEY>')
        .replace(/`[^`]*\/scratchpad`/g, '`<SCRATCHPAD>`')
    }

    const withOn = await wireMessages(true)
    const withOff = await wireMessages(false)

    // Byte-for-byte identical wire history: the display-only row must never
    // reach the API, or the cached prefix and the attribution fingerprint over
    // the first user message would both shift.
    expect(withOn).toBe(withOff)
  })
})
