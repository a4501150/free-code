import { describe, expect, test } from 'bun:test'
import { updateUsage } from '../../src/services/api/claude.js'
import { EMPTY_USAGE } from '../../src/services/api/emptyUsage.js'
import { getContextTokensFromUsage } from '../../src/utils/context.js'

describe('updateUsage', () => {
  test('accepts input_tokens: 0 when message_delta reports a cache split', () => {
    const start = updateUsage(EMPTY_USAGE, {
      input_tokens: 456512,
      output_tokens: 0,
    })
    const merged = updateUsage(start, {
      input_tokens: 0,
      output_tokens: 205,
      cache_creation_input_tokens: 512,
      cache_read_input_tokens: 456000,
    })

    expect(merged.input_tokens).toBe(0)
    expect(merged.cache_creation_input_tokens).toBe(512)
    expect(merged.cache_read_input_tokens).toBe(456000)
    expect(getContextTokensFromUsage(merged)).toBe(456512)
  })

  test('positive delta input_tokens overwrites inclusive message_start total', () => {
    const start = updateUsage(EMPTY_USAGE, {
      input_tokens: 455826,
      output_tokens: 0,
    })
    const merged = updateUsage(start, {
      input_tokens: 18,
      output_tokens: 234,
      cache_creation_input_tokens: 1152,
      cache_read_input_tokens: 454656,
    })

    expect(merged.input_tokens).toBe(18)
    expect(getContextTokensFromUsage(merged)).toBe(455826)
  })

  test('zero delta input_tokens does not clobber a split message_start', () => {
    const start = updateUsage(EMPTY_USAGE, {
      input_tokens: 18,
      output_tokens: 0,
      cache_creation_input_tokens: 1152,
      cache_read_input_tokens: 454656,
    })
    const merged = updateUsage(start, {
      input_tokens: 0,
      output_tokens: 234,
      cache_read_input_tokens: 454656,
    })

    expect(merged.input_tokens).toBe(18)
    expect(getContextTokensFromUsage(merged)).toBe(455826)
  })

  test('explicit zero delta fields do not clobber message_start values', () => {
    const start = updateUsage(EMPTY_USAGE, {
      input_tokens: 18,
      output_tokens: 0,
      cache_creation_input_tokens: 1152,
      cache_read_input_tokens: 454656,
    })
    const merged = updateUsage(start, {
      input_tokens: 0,
      output_tokens: 234,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    })

    // Zero input-side fields with no positive cache split carry no split
    // information — keep the message_start breakdown.

    expect(merged.input_tokens).toBe(18)
    expect(merged.cache_creation_input_tokens).toBe(1152)
    expect(merged.cache_read_input_tokens).toBe(454656)
    expect(merged.output_tokens).toBe(234)
  })
})
