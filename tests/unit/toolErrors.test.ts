import { describe, expect, test } from 'bun:test'
import { ShellError } from '../../src/utils/errors.js'
import { formatError, getErrorParts } from '../../src/utils/toolErrors.js'

describe('ShellError formatting', () => {
  test('leads with the complete-output path for a captured command', () => {
    const outputPath = '/tmp/session/tool-results/cmd.txt'
    const error = new ShellError('', 'failed', 2, false, outputPath)

    expect(getErrorParts(error)[0]).toBe(
      `[exit 2 · full output: ${outputPath}]`,
    )
  })

  test('keeps the complete-output path when large output is elided', () => {
    const outputPath = '/tmp/session/tool-results/cmd.txt'
    const error = new ShellError('x'.repeat(20_000), '', 1, false, outputPath)

    const formatted = formatError(error)
    expect(formatted.startsWith(`[exit 1 · full output: ${outputPath}]`)).toBe(
      true,
    )
    expect(formatted).toContain('characters truncated')
  })
})
