import { describe, expect, test } from 'bun:test'
import {
  buildLargeToolResultMessage,
  generatePreview,
  PERSISTED_OUTPUT_TAG,
} from '../../src/utils/toolResultStorage.js'

// Numbered rows make head/tail membership assertable: 'row 0001' can only
// come from the head, 'row 1000' only from the tail.
const rows = (n: number): string =>
  Array.from(
    { length: n },
    (_, i) => `row ${String(i + 1).padStart(4, '0')}`,
  ).join('\n')

describe('generatePreview head-and-tail split', () => {
  test('content under the cap passes through whole', () => {
    const r = generatePreview('short', 2000)
    expect(r).toEqual({ preview: 'short', hasMore: false })
  })

  test('over-cap content keeps BOTH ends around the omission marker', () => {
    const content = rows(1000)
    const { preview, hasMore } = generatePreview(content, 2000)
    expect(hasMore).toBe(true)
    expect(preview).toContain('row 0001')
    expect(preview).toContain('row 1000')
    expect(preview).not.toContain('row 0500')
    expect(preview.length).toBeLessThanOrEqual(2100)
  })

  test('the marker names the omitted size', () => {
    const content = 'x'.repeat(5000)
    const { preview } = generatePreview(content, 2000)
    expect(preview).toContain('[... 3000 characters omitted ...]')
  })

  test('both cuts prefer a newline boundary', () => {
    const content = rows(1000)
    const { preview } = generatePreview(content, 2000)
    const lines = preview.split('\n')
    // The head's last line and the tail's first line are complete rows, not
    // mid-line slices — every line matches the row pattern or is the marker.
    for (const line of lines) {
      expect(
        /^row \d{4}$/.test(line) ||
          /\[\.\.\. \d+ characters omitted \.\.\.\]/.test(line),
      ).toBe(true)
    }
  })
})

describe('buildLargeToolResultMessage', () => {
  test('wraps the preview with the saved-file reference', () => {
    const message = buildLargeToolResultMessage({
      filepath: '/tmp/sessions/tool-results/x.txt',
      originalSize: 50_000,
      isJson: false,
      preview: 'head\n[... 48000 characters omitted ...]\ntail',
      hasMore: true,
    })
    expect(message.startsWith(PERSISTED_OUTPUT_TAG)).toBe(true)
    expect(message).toContain(
      'Full output saved to: /tmp/sessions/tool-results/x.txt',
    )
    expect(message).toContain('Preview (head and tail; the middle is elided):')
    expect(message).toContain('[... 48000 characters omitted ...]')
  })
})
