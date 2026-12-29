/**
 * Unit tests: fullwidth special-token guard.
 *
 * DeepSeek V4.1 rejects any request whose text carries a fullwidth-bar
 * special token (sgl-project/sglang#39274); tool output can plant one in a
 * transcript and permanently wedge the session. The guard rewrites
 * `<｜…｜>` → `<|…|>` over the provider-neutral DomainMessageRequest —
 * generic rule, no token list, copy-on-write.
 */
import { describe, test, expect } from 'bun:test'
import { sanitizeFullwidthSpecialTokens } from '../../src/services/api/specialTokenGuard.js'

describe('sanitizeFullwidthSpecialTokens: rewrite rule', () => {
  test('rewrites the fullwidth image-placeholder token', () => {
    expect(
      sanitizeFullwidthSpecialTokens('set IMG = "<｜deepseek_image｜>"'),
    ).toBe('set IMG = "<|deepseek_image|>"')
  })

  test('rewrites the whole token zoo and multiple occurrences', () => {
    expect(
      sanitizeFullwidthSpecialTokens(
        '<｜begin▁of▁sentence｜> <｜User｜> <｜deepseek_image｜> and <｜deepseek_image｜> again',
      ),
    ).toBe(
      '<|begin▁of▁sentence|> <|User|> <|deepseek_image|> and <|deepseek_image|> again',
    )
  })

  test('leaves standalone fullwidth bars in prose untouched', () => {
    expect(
      sanitizeFullwidthSpecialTokens('标题｜副标题 以及 单个孤立的 ｜ 竖线'),
    ).toBe('标题｜副标题 以及 单个孤立的 ｜ 竖线')
  })

  test('leaves ASCII-bar tokens untouched (already the escaped form)', () => {
    expect(
      sanitizeFullwidthSpecialTokens('<|deepseek_image|> <|im_start|>'),
    ).toBe('<|deepseek_image|> <|im_start|>')
  })

  test('is idempotent', () => {
    const once = sanitizeFullwidthSpecialTokens('<｜User｜> x')
    expect(sanitizeFullwidthSpecialTokens(once)).toBe(once)
  })

  test('pairs brackets minimally: inner ｜ blocks the match', () => {
    // Inner spans exclude ｜, so "<｜a｜b｜>" has no full pair and stays
    // verbatim; a prose-looking span with a clean inner is still rewritten.
    expect(
      sanitizeFullwidthSpecialTokens(
        '<｜unclosed and ｜> later <｜a｜b｜> tail',
      ),
    ).toBe('<|unclosed and |> later <｜a｜b｜> tail')
  })
})

describe('sanitizeFullwidthSpecialTokens: copy-on-write walk', () => {
  test('rewrites strings nested in messages, tool arguments and schemas', () => {
    const request = {
      model: 'taskforce:deepseek-v4-1-flash',
      system: [{ type: 'text', text: 'sys <｜System｜>' }],
      messages: [
        {
          role: 'tool',
          content: [
            { type: 'text', text: 'quote: <｜deepseek_image｜>' },
            { type: 'text', text: 'clean' },
          ],
        },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              name: 'f',
              input: { cmd: 'echo <｜User｜>' },
            },
          ],
        },
      ],
      tools: [
        {
          name: 'f',
          input_schema: {
            type: 'object',
            description: 'uses <｜Assistant｜>',
          },
        },
      ],
    }
    const out = sanitizeFullwidthSpecialTokens(request)
    expect(out).not.toBe(request)
    expect(out.system[0]!.text).toBe('sys <|System|>')
    expect(out.messages[0]!.content[0]!.text).toBe('quote: <|deepseek_image|>')
    expect(out.messages[0]!.content[1]!.text).toBe('clean')
    expect(out.messages[1]!.content[0]!.input.cmd).toBe('echo <|User|>')
    expect(out.tools[0]!.input_schema.description).toBe('uses <|Assistant|>')
  })

  test('returns the same reference when nothing needs rewriting', () => {
    const request = {
      model: 'taskforce:deepseek-v4-1-flash',
      system: [{ type: 'text', text: 'plain sys' }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi 中文' }] },
      ],
    }
    expect(sanitizeFullwidthSpecialTokens(request)).toBe(request)
  })

  test('rebuilds only the containers on a path to a rewritten string', () => {
    const cleanBlock = { type: 'text', text: 'clean' }
    const dirtyBlock = { type: 'text', text: '<｜User｜>' }
    const cleanMessage = { role: 'user', content: [cleanBlock] }
    const request = {
      messages: [cleanMessage, { role: 'x', content: [dirtyBlock] }],
    }

    const out = sanitizeFullwidthSpecialTokens(request)
    // Siblings of the dirty path keep their references; only containers on
    // the path to the rewritten string are fresh copies.
    expect(out.messages[0]).toBe(cleanMessage)
    expect(out.messages[0]!.content[0]).toBe(cleanBlock)
    expect(out.messages).not.toBe(request.messages)
    expect(out.messages[1]).not.toBe(request.messages[1])
    expect(out.messages[1]!.content[0]).not.toBe(dirtyBlock)
    expect(out.messages[1]!.content[0]!.text).toBe('<|User|>')
    // The input graph is untouched — safe over state shared with the session.
    expect(dirtyBlock.text).toBe('<｜User｜>')
  })

  test('handles array elements that are strings, nulls and numbers', () => {
    const value = { stop: ['<｜x｜>', null, 7, ['nested <｜y｜>']] }
    const out = sanitizeFullwidthSpecialTokens(value)
    expect(out.stop[0]).toBe('<|x|>')
    expect(out.stop[1]).toBe(null)
    expect(out.stop[2]).toBe(7)
    expect(out.stop[3]![0]).toBe('nested <|y|>')
  })
})

describe('sanitizeFullwidthSpecialTokens: signature safety', () => {
  test('does not rewrite signed reasoning text or signature fields', () => {
    const req = {
      messages: [
        {
          role: 'assistant',
          content: [
            {
              type: 'reasoning',
              text: 'contains <|deepseek_image|> token',
              providerState: {
                anthropic: { signature: 'sig<|x|>' },
              },
            },
            { type: 'text', text: 'answer <|deepseek_image|>' },
          ],
        },
      ],
    }
    const out = sanitizeFullwidthSpecialTokens(req) as typeof req
    const blocks = out.messages[0]!.content as Array<Record<string, unknown>>
    expect(blocks[0]!.text).toBe('contains <|deepseek_image|> token')
    expect(blocks[1]!.text).toBe('answer <|deepseek_image|>')
    expect(
      (blocks[0]!.providerState as { anthropic: { signature: string } })
        .anthropic.signature,
    ).toBe('sig<|x|>')
  })
})
