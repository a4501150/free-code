/**
 * Tool Use E2E Tests
 *
 * Tests all tool functionality through the interactive REPL via tmux.
 * Verifies tool results via the mock server's request log and disk side effects.
 * Permission dialogs are approved via submitAndApprove() — testing the real
 * permission pipeline end-to-end.
 */

import { describe, test as bunTest, expect, setDefaultTimeout } from 'bun:test'
setDefaultTimeout(120_000)
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type RequestLogEntry } from '../helpers/mock-server'
import { textResponse, toolUseResponse } from '../helpers/fixture-builders'
import { waitForRequestCount } from '../helpers/mock-server-wait'
import { TmuxSession, createLoggingTest, setupE2ESuite } from './tmux-helpers'

const test = createLoggingTest(bunTest)

// ── Helpers ──────────────────────────────────────────────────

/**
 * Extract tool_result block(s) from a specific request in the mock server log.
 * By default looks at the second request (index 1), which is where tool results
 * appear after the first tool_use response.
 */
function getToolResults(
  log: RequestLogEntry[],
  requestIndex = 1,
): Array<{
  type: string
  tool_use_id: string
  content: unknown
  is_error?: boolean
}> {
  const messages = log[requestIndex].body.messages as Array<{
    role: string
    content: Array<{
      type: string
      tool_use_id?: string
      content?: unknown
      is_error?: boolean
    }>
  }>
  const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')
  if (!lastUserMsg || !Array.isArray(lastUserMsg.content)) return []
  return lastUserMsg.content.filter(c => c.type === 'tool_result') as Array<{
    type: string
    tool_use_id: string
    content: unknown
    is_error?: boolean
  }>
}

/**
 * Stringify the content field of a tool_result for assertion matching.
 */
function resultContentString(
  toolResult: { content: unknown } | undefined,
): string {
  if (!toolResult) return ''
  const c = toolResult.content
  if (typeof c === 'string') return c
  return JSON.stringify(c)
}

// ── Tests ────────────────────────────────────────────────────

describe('Tool Use E2E', () => {
  const { server, startSession } = setupE2ESuite()
  let session: TmuxSession

  describe('Basic Tools', () => {
    test('a failing Bash command keeps its complete output file', async () => {
      session = await startSession()
      const command =
        'for i in $(seq 1 1500); do printf \'fail row %04d padding padding padding padding\\n\' "$i"; done; exit 7'

      server.reset([
        toolUseResponse([{ name: 'Bash', input: { command } }]),
        textResponse('Command failed'),
      ])
      await session.submitAndApprove('Run a large failing command')
      const log = await waitForRequestCount(server, 2, {
        description: 'large Bash failure tool_result request',
      })
      const toolResult = getToolResults(log)[0]
      expect(toolResult.is_error).toBe(true)

      const result = resultContentString(toolResult)
      const pathMatch = /^\[exit 7 · full output: ([^\]]+)\]/.exec(result)
      expect(pathMatch).not.toBeNull()
      const full = await readFile(pathMatch![1], 'utf-8')
      expect(full).toContain('fail row 0001')
      expect(full).toContain('fail row 1500')
    })

    test('basic Bash, Read, Edit, and Write tool results', async () => {
      session = await startSession()

      server.reset([
        toolUseResponse([
          { name: 'Bash', input: { command: 'echo "hello from bash"' } },
        ]),
        textResponse('Done'),
      ])
      await session.submitAndApprove('Run echo hello')
      let log = await waitForRequestCount(server, 2, {
        description: 'Bash success tool_result request',
      })
      let toolResults = getToolResults(log)
      expect(toolResults.length).toBe(1)
      expect(toolResults[0].is_error).not.toBe(true)
      expect(resultContentString(toolResults[0])).toContain('hello from bash')

      server.reset([
        toolUseResponse([{ name: 'Bash', input: { command: 'exit 1' } }]),
        textResponse('Command failed'),
      ])
      await session.submitAndApprove('Run failing command')
      log = await waitForRequestCount(server, 2, {
        description: 'Bash failure tool_result request',
      })
      toolResults = getToolResults(log)
      expect(toolResults.length).toBe(1)
      expect(toolResults[0].is_error).toBe(true)

      const readFilePath = join(session.cwd, 'test-read.txt')
      await writeFile(
        readFilePath,
        'Read integration test content line one\nLine two',
      )
      server.reset([
        toolUseResponse([{ name: 'Read', input: { file_path: readFilePath } }]),
        textResponse('File read successfully'),
      ])
      await session.submitAndApprove('Read the test file')
      log = await waitForRequestCount(server, 2, {
        description: 'Read tool_result request',
      })
      toolResults = getToolResults(log)
      expect(toolResults.length).toBe(1)
      expect(toolResults[0].is_error).not.toBe(true)
      const readContent = resultContentString(toolResults[0])
      expect(readContent).toContain('Read integration test content line one')
      expect(readContent).toContain('Line two')

      const editFilePath = join(session.cwd, 'test-edit.txt')
      const editOriginal = 'The quick brown fox jumps over the lazy dog.'
      await writeFile(editFilePath, editOriginal)
      server.reset([
        toolUseResponse([{ name: 'Read', input: { file_path: editFilePath } }]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: editFilePath,
              old_string: 'quick brown fox',
              new_string: 'slow red turtle',
            },
          },
        ]),
        textResponse('Edit complete'),
      ])
      await session.submitAndApprove('Edit the file')
      log = await waitForRequestCount(server, 3, {
        description: 'Edit tool_result request',
      })
      toolResults = getToolResults(log, 2)
      expect(toolResults.length).toBe(1)
      expect(toolResults[0].is_error).not.toBe(true)
      const editedContent = await readFile(editFilePath, 'utf-8')
      expect(editedContent).toContain('slow red turtle')
      expect(editedContent).not.toContain('quick brown fox')

      const newFile = join(session.cwd, 'newly-written.txt')
      server.reset([
        toolUseResponse([
          {
            name: 'Write',
            input: {
              file_path: newFile,
              content: 'This file was created by the Write tool.\nSecond line.',
            },
          },
        ]),
        textResponse('File written'),
      ])
      await session.submitAndApprove('Write a new file')
      log = await waitForRequestCount(server, 2, {
        description: 'Write tool_result request',
      })
      toolResults = getToolResults(log)
      expect(toolResults.length).toBe(1)
      expect(toolResults[0].is_error).not.toBe(true)
      const fileContent = await readFile(newFile, 'utf-8')
      expect(fileContent).toContain('This file was created by the Write tool.')
      expect(fileContent).toContain('Second line.')
    })

    test('an Edit in a later response is approved by the ledger without a re-Read', async () => {
      session = await startSession()

      const filePath = join(session.cwd, 'edit-chain.txt')
      await writeFile(filePath, 'one\ntwo\nthree')
      // The first Edit refreshes the ledger with its own content, so the
      // follow-up in the next response verifies against the post-edit state
      // without a re-Read.

      server.reset([
        toolUseResponse([{ name: 'Read', input: { file_path: filePath } }]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'two',
              new_string: 'two-b',
            },
          },
        ]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'three',
              new_string: 'THREE',
            },
          },
        ]),
        textResponse('Both edits applied'),
      ])

      await session.submitAndApprove('Edit the file twice')
      const log = await waitForRequestCount(server, 4, {
        description: 'second Edit tool_result request',
      })

      const firstEdit = resultContentString(getToolResults(log, 2)[0])
      expect(firstEdit).toContain('updated successfully')
      expect(firstEdit).toContain('file state is current in your context')

      const secondEdit = getToolResults(log, 3)[0]
      expect(secondEdit.is_error).not.toBe(true)
      expect(await readFile(filePath, 'utf-8')).toBe('one\ntwo-b\nTHREE')
    })

    test('two Edits of the same file in one response serialize and both apply', async () => {
      session = await startSession()

      const filePath = join(session.cwd, 'edit-serialize.txt')
      await writeFile(filePath, 'one\ntwo\nthree')
      // Both edits are issued in the same response before either result is
      // seen. Edits to one file serialize on a per-file lock and each
      // re-plans against the previous result, so both apply sequentially.

      server.reset([
        toolUseResponse([{ name: 'Read', input: { file_path: filePath } }]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'one',
              new_string: 'one\none-b',
            },
          },
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'three',
              new_string: 'THREE',
            },
          },
        ]),
        textResponse('Both edits applied'),
      ])

      await session.submitAndApprove('Edit the file twice')
      const log = await waitForRequestCount(server, 3, {
        description: 'both Edit tool_results request',
      })

      const [edit1, edit2] = getToolResults(log, 2)
      expect(edit1.is_error).not.toBe(true)
      expect(resultContentString(edit1)).toContain('updated successfully')
      expect(edit2.is_error).not.toBe(true)
      expect(resultContentString(edit2)).toContain('updated successfully')
      expect(await readFile(filePath, 'utf-8')).toBe('one\none-b\ntwo\nTHREE')
    })

    test('an Edit of a never-read file applies when the match is unique', async () => {
      session = await startSession()

      const filePath = join(session.cwd, 'blind-edit.txt')
      await writeFile(filePath, 'alpha beta gamma')

      server.reset([
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'beta',
              new_string: 'BETA',
            },
          },
        ]),
        textResponse('Blind edit applied'),
      ])

      await session.submitAndApprove('Edit without reading')
      const log = await waitForRequestCount(server, 2, {
        description: 'blind Edit tool_result request',
      })

      const toolResults = getToolResults(log)
      expect(toolResults[0].is_error).not.toBe(true)
      expect(resultContentString(toolResults[0])).toContain(
        'you had not opened this file',
      )
      expect(await readFile(filePath, 'utf-8')).toBe('alpha BETA gamma')
    })

    test('an ambiguous Edit errors, and extended context disambiguates on retry', async () => {
      session = await startSession()

      const filePath = join(session.cwd, 'dup-edit.txt')
      await writeFile(filePath, 'dup x\nkeep\ndup x')

      server.reset([
        toolUseResponse([{ name: 'Read', input: { file_path: filePath } }]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'dup x',
              new_string: 'mark',
            },
          },
        ]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'keep\ndup x',
              new_string: 'keep\nmark',
            },
          },
        ]),
        textResponse('Disambiguated edit applied'),
      ])

      await session.submitAndApprove('Edit the duplicated line')
      const log = await waitForRequestCount(server, 4, {
        description: 'disambiguated Edit tool_result request',
      })

      const ambiguous = getToolResults(log, 2)[0]
      expect(ambiguous.is_error).toBe(true)
      expect(resultContentString(ambiguous)).toContain('Found 2 matches')
      // The error names the candidate lines so one retry can widen context.
      expect(resultContentString(ambiguous)).toContain(
        'Matches start at lines: 1, 3',
      )

      const retry = getToolResults(log, 3)[0]
      expect(retry.is_error).not.toBe(true)
      expect(await readFile(filePath, 'utf-8')).toBe('dup x\nkeep\nmark')
    })

    test('a Bash cat of a file licenses an Edit without a Read', async () => {
      session = await startSession()

      const filePath = join(session.cwd, 'bash-seen-edit.txt')
      await writeFile(filePath, 'visible from bash\nsecond line')

      server.reset([
        toolUseResponse([
          { name: 'Bash', input: { command: `cat ${filePath}` } },
        ]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: filePath,
              old_string: 'visible from bash',
              new_string: 'seen via bash',
            },
          },
        ]),
        textResponse('Bash-then-edit applied'),
      ])

      await session.submitAndApprove('Show then edit via bash')
      const log = await waitForRequestCount(server, 3, {
        description: 'Edit-after-Bash-cat tool_result request',
      })

      const edit = getToolResults(log, 2)[0]
      expect(edit.is_error).not.toBe(true)
      expect(resultContentString(edit)).toContain('updated successfully')
      expect(await readFile(filePath, 'utf-8')).toBe(
        'seen via bash\nsecond line',
      )
    })
  })

  describe('Parallel Tool Calls', () => {
    test('parallel Bash and file tools return all tool_results', async () => {
      session = await startSession()

      const testFile = join(session.cwd, 'parallel-read.txt')
      await writeFile(testFile, 'parallel read content')

      server.reset([
        toolUseResponse([
          {
            name: 'Bash',
            input: { command: 'echo "parallel_bash_output"' },
          },
          { name: 'Read', input: { file_path: testFile } },
        ]),
        textResponse('Both tools completed'),
      ])
      await session.submitAndApprove('Run bash and read file')
      let log = await waitForRequestCount(server, 2, {
        description: 'Bash + Read parallel tool_result request',
      })
      let toolResults = getToolResults(log)
      expect(toolResults.length).toBe(2)
      for (const tr of toolResults) {
        expect(tr.is_error).not.toBe(true)
      }
      const allContent = toolResults
        .map(tr => resultContentString(tr))
        .join('\n')
      expect(allContent).toContain('parallel_bash_output')
      expect(allContent).toContain('parallel read content')

      server.reset([
        toolUseResponse([
          { name: 'Bash', input: { command: 'echo "parallel_a"' } },
          { name: 'Bash', input: { command: 'echo "parallel_b"' } },
        ]),
        textResponse('Both parallel commands completed'),
      ])
      await session.submitAndApprove('Run two commands in parallel')
      log = await waitForRequestCount(server, 2, {
        description: 'two parallel Bash tool_result request',
      })
      toolResults = getToolResults(log)
      expect(toolResults.length).toBe(2)

      server.reset([
        toolUseResponse([
          { name: 'Bash', input: { command: 'echo "one"' } },
          { name: 'Bash', input: { command: 'echo "two"' } },
          { name: 'Bash', input: { command: 'echo "three"' } },
        ]),
        textResponse('All three completed'),
      ])
      await session.submitAndApprove('Run three commands')
      log = await waitForRequestCount(server, 2, {
        description: 'three parallel Bash tool_result request',
      })
      toolResults = getToolResults(log)
      expect(toolResults.length).toBe(3)
    })

    test('parallel mixed failure and sequential follow-up are handled', async () => {
      session = await startSession()

      server.reset([
        toolUseResponse([
          { name: 'Bash', input: { command: 'echo "success"' } },
          { name: 'Bash', input: { command: 'false' } },
        ]),
        textResponse('One command succeeded and one failed'),
      ])
      await session.submitAndApprove('Run mixed commands')
      let log = await waitForRequestCount(server, 2, {
        description: 'mixed parallel Bash tool_result request',
      })
      let toolResults = getToolResults(log)
      expect(toolResults.length).toBe(2)

      server.reset([
        toolUseResponse([
          { name: 'Bash', input: { command: 'echo "p1"' } },
          { name: 'Bash', input: { command: 'echo "p2"' } },
        ]),
        toolUseResponse([{ name: 'Bash', input: { command: 'echo "seq"' } }]),
        textResponse('All done: p1, p2, seq'),
      ])
      await session.submitAndApprove('Run parallel then sequential')
      log = await waitForRequestCount(server, 3, {
        description: 'parallel then sequential tool requests',
      })
      expect(log.length).toBeGreaterThanOrEqual(3)
    })
  })

  describe('Parallel Agent Tool Calls', () => {
    test('multiple concurrent agents complete without infinite re-render crash', async () => {
      // Regression test: GroupedAgentToolUseView renders a live timer via
      // useNow() when multiple agents run concurrently. A broken getSnapshot
      // (returning Date.now() directly to useSyncExternalStore) caused
      // "Maximum update depth exceeded" and crashed the CLI.
      //
      // Response queue:
      //   0: main → 2 parallel Agent tool_use blocks
      //   1: subagent 1 text response
      //   2: subagent 2 text response
      //   3: main → final text after collecting agent results
      server.reset([
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'First parallel task',
              prompt: 'Return the word hello',
            },
          },
          {
            name: 'Agent',
            input: {
              description: 'Second parallel task',
              prompt: 'Return the word world',
            },
          },
        ]),
        // Concurrent agents each report and end via explicit FinishRun; the
        // prompt-text selector routes each agent to its own entry no matter
        // which one arrives first.
        {
          selector: (b: { messages?: unknown }) =>
            JSON.stringify(b.messages ?? '').includes('Return the word hello'),
          response: toolUseResponse(
            [{ name: 'FinishRun', input: {} }],
            'hello',
          ),
        },
        {
          selector: (b: { messages?: unknown }) =>
            JSON.stringify(b.messages ?? '').includes('Return the word world'),
          response: toolUseResponse(
            [{ name: 'FinishRun', input: {} }],
            'world',
          ),
        },
        textResponse('Both agents finished successfully'),
      ])

      session = await startSession()

      // If the useNow bug is present, the CLI crashes during grouped agent
      // rendering and never returns to idle — submitAndApprove times out.
      const screen = await session.submitAndApprove(
        'Run two agents in parallel',
        30_000,
      )

      // Verify no crash error appeared in the terminal
      expect(screen).not.toContain('Maximum update depth exceeded')

      // Verify the main agent completed at least one round-trip
      const log = server.getRequestLog()
      expect(log.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('Tool Header Display', () => {
    test('Edit tool compact mode shows only file_path', async () => {
      session = await startSession()

      const editFile = join(session.cwd, 'compact-edit.txt')
      const compactOriginal = 'alpha beta gamma'
      await writeFile(editFile, compactOriginal)

      // Read first (required before Edit), then Edit
      server.reset([
        toolUseResponse([{ name: 'Read', input: { file_path: editFile } }]),
        toolUseResponse([
          {
            name: 'Edit',
            input: {
              file_path: editFile,
              old_string: 'beta',
              new_string: 'BETA',
            },
          },
        ]),
        textResponse('Edit applied'),
      ])
      const screen = await session.submitAndApprove('Edit the file', 60_000)

      // In compact mode (default), the header should show only file_path,
      // NOT the old_string/new_string payload (the diff body below the header
      // still shows the changed content, which is expected).
      expect(screen).not.toContain('old_string')
      expect(screen).not.toContain('new_string')
      // The header should show "Update(file_path: ...)"
      expect(screen).toMatch(/Update\(file_path:/)
    })

    test('tool name and params have no space between them', async () => {
      session = await startSession()

      // Use Agent tool — its header is NOT collapsed and stays visible
      // after resolution as "Agent(description: ...)".
      server.reset([
        toolUseResponse([
          {
            name: 'Agent',
            input: {
              description: 'nospace header test',
              prompt: 'Return hello',
            },
          },
        ]),
        toolUseResponse([{ name: 'FinishRun', input: {} }], 'hello'),
        textResponse('Agent finished'),
      ])
      const screen = await session.submitAndApprove('Run an agent', 30_000)

      // The resolved header should read "Agent(nospace header test)" with
      // no space before the paren — NOT "Agent (nospace header test)".
      expect(screen).toMatch(/Agent\(nospace header test\)/)
      expect(screen).not.toMatch(/Agent \(nospace header test\)/)
    })
  })
})
