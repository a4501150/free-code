/**
 * WebUI bash-mode parity: a `!` command submitted from an attached client
 * executes locally under a PTY (not as model prompt text), registers as an
 * interactive task, streams its raw output through from-zero task_output
 * reads, and accepts input through the task_input command — the full round
 * trip the browser terminal is built on. Asserted on the wire surface; the
 * request log proves the command never went to the model.
 */
import { describe, expect, setDefaultTimeout, test as bunTest } from 'bun:test'
import { waitFor } from '../helpers/wait-helpers'
import { TmuxSession, createLoggingTest, setupE2ESuite } from './tmux-helpers'
import { readAttachDescriptor } from '../../src/server/descriptor'
import { connectSurfaceClient } from '../../src/webui/gateway/surfaceClient'
import { readdir } from 'fs/promises'
import { join } from 'path'
import type { WireEvent } from '../../src/session/wire'

setDefaultTimeout(180_000)
const test = createLoggingTest(bunTest)

/**
 * Waits until the CLI is attachable and returns its pid.
 *
 * The pid file lands before the wire surface's descriptor does: the surface
 * starts after session registration resolves, and writes its descriptor from
 * the listen callback. A gateway sees that window as "registered but not yet
 * attachable", so the test waits for the descriptor rather than the pid file.
 */
async function waitForAttachablePid(configDir: string): Promise<number> {
  // The attach paths derive from the config home, and the CLI runs with an
  // isolated one. Point this process at the same place before reading it.
  process.env.FREECODE_CONFIG_DIR = configDir
  process.env.CLAUDE_CONFIG_DIR = configDir
  return waitFor(
    async () => {
      try {
        const files = await readdir(join(configDir, 'sessions'))
        const pidFile = files.find(f => /^\d+\.json$/.test(f))
        if (!pidFile) return 0
        const pid = parseInt(pidFile.slice(0, -5), 10)
        return readAttachDescriptor(pid).ok ? pid : 0
      } catch {
        return 0
      }
    },
    pid => pid > 0,
    { description: 'the CLI to become attachable', timeoutMs: 30_000 },
  )
}

/** Collects stream events, with a helper to await one matching a predicate. */
function makeCollector() {
  const events: WireEvent[] = []
  return {
    events,
    handlers: {
      onEvent: (_seq: number, event: WireEvent) => {
        events.push(event)
      },
      onClose: () => {},
    },
    waitForEvent: <K extends WireEvent['kind']>(
      kind: K,
      predicate: (event: Extract<WireEvent, { kind: K }>) => boolean = () =>
        true,
      description = `a ${kind} event`,
    ) =>
      waitFor(
        () =>
          events.filter(
            (e): e is Extract<WireEvent, { kind: K }> => e.kind === kind,
          ),
        matches => matches.some(predicate),
        { description, timeoutMs: 30_000 },
      ).then(matches => matches.filter(predicate).at(-1)!),
  }
}

describe('WebUI interactive bash', () => {
  const { server, startSession } = setupE2ESuite()
  let session: TmuxSession

  test('`!` from the client runs locally, streams, and takes task_input', async () => {
    server.reset([])
    session = await startSession()

    const pid = await waitForAttachablePid(session.configDirPath!)
    const collector = makeCollector()
    const client = await connectSurfaceClient(pid, collector.handlers)

    try {
      await collector.waitForEvent('snapshot')

      const submitted = await client.command('prompt', {
        kind: 'prompt',
        commandId: crypto.randomUUID(),
        content:
          `! bash -c 'printf "\\033[32m🎉 ready\\033[0m\\n"; ` +
          `read -s -p "WebPass: " p; echo "got $p"'`,
        delivery: 'next',
        // The surface snapshot carries the epoch the command must match.
        sessionEpoch: client.meta.sessionEpoch,
      })
      expect(submitted.ok, JSON.stringify(submitted.error ?? '')).toBe(true)

      // The run registers as an interactive local_bash task immediately —
      // the browser terminal needs its id before the first byte.
      const interactiveTask = await collector.waitForEvent(
        'tasks',
        event =>
          event.tasks.some(
            task =>
              task.kind === 'local_bash' &&
              task.interactive === true &&
              task.status === 'running',
          ),
        'an interactive local_bash task to register',
      )
      const taskId = interactiveTask.tasks.find(
        task => task.kind === 'local_bash' && task.interactive,
      )!.id

      // Raw deltas from byte zero: the terminal emulator needs the complete
      // stream, not a text tail. Each read asks from the last position and
      // appends, so a poll can neither duplicate nor reorder bytes.
      let offset = 0
      const raw = { text: '' }
      const readMore = async (): Promise<boolean> => {
        const output = await client.taskOutput(taskId, undefined, offset)
        if (!output) return false
        offset = output.offset
        raw.text += output.content
        return true
      }

      // Invariant: byte-range deltas carry valid text only. A split
      // multi-byte sequence would surface as U+FFFD in the stream the
      // browser feeds to xterm and corrupt the character forever.
      await waitFor(
        readMore,
        ok =>
          ok && raw.text.includes('🎉 ready') && !raw.text.includes('\uFFFD'),
        { description: 'the colored emoji line to stream intact' },
      )

      await waitFor(
        readMore,
        ok => ok && raw.text.includes('WebPass:'),
        "the child's password prompt to stream",
      )

      // Input flows through the command route into the PTY; the typed
      // password is never persisted to any transcript.
      const typed = await client.command('task_input', {
        kind: 'task_input',
        taskId,
        data: 'hunter3\r',
      })
      expect(typed.ok, JSON.stringify(typed.error ?? '')).toBe(true)

      await waitFor(
        readMore,
        ok => ok && raw.text.includes('got hunter3'),
        'the echo of the typed password to stream',
      )

      // Local execution, end to end: the bash command never reached the
      // model — the whole flow rode the wire surface.
      expect(server.getRequestLog().length).toBe(0)
    } finally {
      client.close()
    }
  })
})
