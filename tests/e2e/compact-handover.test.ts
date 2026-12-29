/**
 * Manual compact handover E2E.
 *
 * Verifies the A -> B session handover:
 * 1. `/compact` shows the collapsed `compacted from session <id>` row.
 * 2. The summary request creates session B without auto-sending a post-compact
 *    API call; the next prompt is the first request in B.
 * 3. A's transcript is untouched (original prompt, no handover attachment);
 *    B's transcript persists the handover attachment + summary and can be
 *    resumed with `--continue`.
 */

import {
  describe,
  test as bunTest,
  expect,
  afterEach,
  setDefaultTimeout,
} from 'bun:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { textResponse } from '../helpers/fixture-builders'
import { waitFor } from '../helpers/wait-helpers'
import { createLoggingTest, setupE2ESuite } from './tmux-helpers'

setDefaultTimeout(180_000)

const test = createLoggingTest(bunTest)

async function listJsonlFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const queue = [root]
  while (queue.length > 0) {
    const dir = queue.shift()!
    let entries: Awaited<ReturnType<typeof readdir>>
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) queue.push(path)
      else if (entry.name.endsWith('.jsonl')) out.push(path)
    }
  }
  return out
}

async function readSessionFiles(configDir: string): Promise<string[]> {
  const files = await listJsonlFiles(join(configDir, 'projects'))
  return Promise.all(files.map(file => readFile(file, 'utf8')))
}

describe('Manual compact handover', () => {
  const { server, startSession } = setupE2ESuite()
  let cwd: string | null = null
  let configDir: string | null = null
  let homeDir: string | null = null

  afterEach(async () => {
    for (const d of [cwd, configDir, homeDir]) {
      if (d) await rm(d, { recursive: true, force: true }).catch(() => {})
    }
    cwd = null
    configDir = null
    homeDir = null
  })

  test('/compact hands off to session B, keeps A untouched, and B resumes', async () => {
    cwd = await mkdtemp(join(tmpdir(), 'e2e-compact-handover-cwd-'))
    configDir = await mkdtemp(join(tmpdir(), 'e2e-compact-handover-config-'))
    homeDir = await mkdtemp(join(tmpdir(), 'e2e-compact-handover-home-'))

    server.reset([
      textResponse('FIRST-REPLY'),
      textResponse('SUMMARY-OF-A'),
      textResponse('AFTER-COMPACT-REPLY'),
      textResponse('RESUMED-B-REPLY'),
    ])

    let session = await startSession({
      cwd,
      reuseConfigDir: configDir,
      reuseHomeDir: homeDir,
    })
    await session.submitAndWaitForResponse('FIRST-PROMPT-MARKER')
    await session.waitForText('FIRST-REPLY', 20_000)
    expect(server.getRequestLog()).toHaveLength(1)

    await session.sendLine('/compact')
    const compacted = await session.waitForText(
      'compacted from session',
      20_000,
    )
    expect(compacted).toContain('compacted from session')

    // Manual compact stops in B: only the summary fork request ran.
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(server.getRequestLog()).toHaveLength(2)

    // Persistence: A keeps its prompt and has no handover attachment; B holds
    // the handover summary and does not duplicate A's conversation.
    const sessionFiles = await waitFor(
      () => readSessionFiles(configDir!),
      files =>
        files.some(text => text.includes('"session_handover"')) &&
        files.some(
          text =>
            text.includes('FIRST-PROMPT-MARKER') &&
            !text.includes('"session_handover"'),
        ),
      { description: 'sessions A and B persisted', timeoutMs: 15_000 },
    )
    const aFile = sessionFiles.find(
      text =>
        text.includes('FIRST-PROMPT-MARKER') &&
        !text.includes('"session_handover"'),
    )!
    const bFile = sessionFiles.find(text =>
      text.includes('"session_handover"'),
    )!
    expect(aFile).not.toContain('SUMMARY-OF-A')
    expect(bFile).toContain('SUMMARY-OF-A')
    expect(bFile).not.toContain('FIRST-PROMPT-MARKER')

    // The next prompt runs in B from the handover summary.
    await session.submitAndWaitForResponse('AFTER-COMPACT-PROMPT')
    await session.waitForText('AFTER-COMPACT-REPLY', 20_000)
    const compactLog = server.getRequestLog()
    expect(compactLog).toHaveLength(3)
    const afterCompactBody = JSON.stringify(compactLog[2]!.body.messages ?? [])
    expect(afterCompactBody).toContain('SUMMARY-OF-A')
    expect(afterCompactBody).toContain(
      'system-reminder type=\\"session_handover\\"',
    )
    expect(afterCompactBody).toContain(
      'This session is being continued from a previous conversation',
    )
    // Manual compact does not auto-continue.
    expect(afterCompactBody).not.toContain(
      'Continue the conversation from where it left off',
    )
    expect(afterCompactBody).not.toContain('FIRST-PROMPT-MARKER')

    await session.stop()
    session = await startSession({
      cwd,
      reuseConfigDir: configDir,
      reuseHomeDir: homeDir,
      additionalArgs: ['--continue'],
    })
    // B resumes from the persisted seed with its handover row.
    await session.waitForText('compacted from session', 20_000)
    await session.submitAndWaitForResponse('RESUME-PROMPT')
    await session.waitForText('RESUMED-B-REPLY', 20_000)
    const resumedLog = server.getRequestLog()
    expect(resumedLog).toHaveLength(4)
    const resumedBody = JSON.stringify(resumedLog[3]!.body.messages ?? [])
    expect(resumedBody).toContain('SUMMARY-OF-A')
    expect(resumedBody).not.toContain('FIRST-PROMPT-MARKER')
  })
})
