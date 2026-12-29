import { describe, test, expect } from 'bun:test'
import {
  anthropicBlockToDomain,
  domainBlockToAnthropic,
  encodeProviderStateCarrier,
  decodeProviderStateCarrier,
  anthropicMessageToDomain,
} from '../../src/types/domainConversion.js'

describe('provider-state carrier', () => {
  test('round-trips non-anthropic state on text/tool_use blocks', () => {
    const carrier = encodeProviderStateCarrier({
      vertex: { thoughtSignature: 'sig-1' },
    })
    const wire = {
      type: 'tool_use',
      id: 't1',
      name: 'bash',
      input: {},
      signature: carrier,
    }
    const domain = anthropicBlockToDomain(wire)
    expect(domain).toMatchObject({
      type: 'tool_use',
      providerState: { vertex: { thoughtSignature: 'sig-1' } },
    })
    const back = domainBlockToAnthropic(domain)
    expect(back).toMatchObject({ type: 'tool_use', signature: carrier })
    expect(back).not.toHaveProperty('providerState')
  })

  test('keeps anthropic thinking signatures intact and does not treat them as carrier', () => {
    expect(decodeProviderStateCarrier('real-anthropic-signature')).toBeNull()
    const domain = anthropicBlockToDomain({
      type: 'thinking',
      thinking: 'hmm',
      signature: 'real-anthropic-signature',
    })
    expect(domain).toMatchObject({
      type: 'reasoning',
      providerState: { anthropic: { signature: 'real-anthropic-signature' } },
    })
    expect(domainBlockToAnthropic(domain)).toEqual({
      type: 'thinking',
      thinking: 'hmm',
      signature: 'real-anthropic-signature',
    })
  })

  test('copies input_transformations from the wire message', () => {
    const msg = anthropicMessageToDomain({
      id: 'm1',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-6',
      content: [],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
      input_transformations: [{ type: 'thinking_block_dropped' }],
    })
    expect(msg.input_transformations).toEqual([
      { type: 'thinking_block_dropped' },
    ])
  })
})
