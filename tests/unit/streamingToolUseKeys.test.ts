import { describe, expect, test } from 'bun:test'
import { getStreamingToolUseMessages } from '../../src/components/messagesModel.js'
import { type StreamingToolUse } from '../../src/utils/messages.js'
import { stableUUIDFromString, validateUuid } from '../../src/utils/uuid.js'

function preview(id: string, name: string, index: number): StreamingToolUse {
  return {
    index,
    contentBlock: { type: 'tool_use', id, name, input: {} },
    unparsedToolInput: '',
  }
}

describe('streaming tool use preview keys', () => {
  test('parallel previews sharing a 24-char id prefix get distinct stable uuids', () => {
    const id1 = 'toolu_gemini_1798869521208_1'
    const id2 = 'toolu_gemini_1798869521208_2'
    // The provider embeds a timestamp, so parallel calls share this prefix.
    expect(id1.slice(0, 24)).toBe(id2.slice(0, 24))

    const streamingToolUses = [preview(id1, 'Edit', 2), preview(id2, 'Bash', 3)]
    const first = getStreamingToolUseMessages({
      streamingToolUses,
      inProgressToolUseIDs: new Set(),
      normalizedToolUseIDs: new Set(),
    })
    const second = getStreamingToolUseMessages({
      streamingToolUses,
      inProgressToolUseIDs: new Set(),
      normalizedToolUseIDs: new Set(),
    })

    expect(first).toHaveLength(2)
    expect(first[0]!.uuid).not.toBe(first[1]!.uuid)
    // Stable across recomputation so React does not remount the preview row.
    expect(first[0]!.uuid).toBe(second[0]!.uuid)
    expect(first[1]!.uuid).toBe(second[1]!.uuid)
    expect(validateUuid(first[0]!.uuid)).toBe(first[0]!.uuid)
  })

  test('stableUUIDFromString hashes the whole input', () => {
    // Differ at the head, share the tail; differ at the tail, share the head.
    expect(stableUUIDFromString('a_toolu')).not.toBe(
      stableUUIDFromString('b_toolu'),
    )
    expect(stableUUIDFromString('toolu_a_1')).not.toBe(
      stableUUIDFromString('toolu_a_2'),
    )
    expect(stableUUIDFromString('toolu_a_1')).toBe(
      stableUUIDFromString('toolu_a_1'),
    )
  })
})
