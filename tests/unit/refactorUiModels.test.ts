import { describe, expect, test } from 'bun:test'
import {
  buildDefaultExportFilename,
  extractFirstPrompt,
  normalizeExportFilename,
  sanitizeFilename,
} from '../../src/utils/exportModel.js'
import { fileExtension } from '../../src/commands/copy/copyModel.js'
import { parseRipgrepLine } from '../../src/components/globalSearchModel.js'
import { formatChannelEntry } from '../../src/utils/channelFormatting.js'
import { getAgentToolsDisplay } from '../../src/components/agents/new-agent-creation/agentWizardModel.js'

describe('exportModel', () => {
  test('normalizeExportFilename appends .txt and replaces other extensions', () => {
    expect(normalizeExportFilename('notes')).toBe('notes.txt')
    expect(normalizeExportFilename('notes.md')).toBe('notes.txt')
    expect(normalizeExportFilename('notes.txt')).toBe('notes.txt')
  })

  test('sanitizeFilename lowercases and dashes whitespace', () => {
    expect(sanitizeFilename('Hello, World!  Again')).toBe('hello-world-again')
  })

  test('buildDefaultExportFilename falls back when prompt is empty', () => {
    const date = new Date(2026, 0, 2, 3, 4, 5)
    expect(buildDefaultExportFilename('', date)).toBe(
      'conversation-2026-01-02-030405.txt',
    )
    expect(buildDefaultExportFilename('Fix the bug', date)).toBe(
      '2026-01-02-030405-fix-the-bug.txt',
    )
  })

  test('extractFirstPrompt takes first line of first user message', () => {
    const messages = [
      { type: 'assistant', message: { content: [] } },
      {
        type: 'user',
        message: {
          content: [{ type: 'text', text: 'Hello there\nsecond line' }],
        },
      },
    ] as never
    expect(extractFirstPrompt(messages)).toBe('Hello there')
  })
})

describe('copyModel', () => {
  test('fileExtension sanitizes language and falls back to .txt', () => {
    expect(fileExtension('tsx')).toBe('.tsx')
    expect(fileExtension('../../etc/passwd')).toBe('.etcpasswd')
    expect(fileExtension('plaintext')).toBe('.txt')
    expect(fileExtension(undefined)).toBe('.txt')
  })
})

describe('globalSearchModel', () => {
  test('parseRipgrepLine parses path:line:text', () => {
    expect(parseRipgrepLine('src/a.ts:12:const x = 1')).toEqual({
      file: 'src/a.ts',
      line: 12,
      text: 'const x = 1',
    })
    expect(parseRipgrepLine('not a match')).toBeNull()
  })
})

describe('channelFormatting', () => {
  test('formats plugin and server channel entries', () => {
    expect(
      formatChannelEntry({
        kind: 'plugin',
        name: 'plug',
        marketplace: 'mkt',
      } as never),
    ).toBe('plugin:plug@mkt')
    expect(formatChannelEntry({ kind: 'server', name: 'srv' } as never)).toBe(
      'server:srv',
    )
  })
})

describe('agentWizardModel', () => {
  test('getAgentToolsDisplay summarizes tool lists', () => {
    expect(getAgentToolsDisplay(undefined)).toBe('All tools')
    expect(getAgentToolsDisplay([])).toBe('None')
    expect(getAgentToolsDisplay(['Read'])).toBe('Read')
    expect(getAgentToolsDisplay(['Read', 'Write'])).toBe('Read and Write')
    expect(getAgentToolsDisplay(['Read', 'Write', 'Bash'])).toBe(
      'Read, Write, and Bash',
    )
  })
})
