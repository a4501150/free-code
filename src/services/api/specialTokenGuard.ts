import { logForDebugging } from '../../utils/debug.js'

/**
 * Fullwidth special-token guard, applied to the provider-neutral
 * DomainMessageRequest before any adapter constructs its wire body — so every
 * adapter is covered and new ones inherit the protection for free.
 *
 * Some providers hard-reject any request whose text carries one of their
 * reserved special tokens. The live case is DeepSeek V4.1: its whole token
 * zoo (`<｜deepseek_image｜>`, `<｜User｜>`, `<｜tool▁calls▁begin｜>`, …) uses
 * U+FF5C FULLWIDTH VERTICAL LINE bars, and a literal occurrence of the image
 * placeholder in message text is rejected with 400 (sgl-project/sglang#39274).
 * Tool output can plant one in a transcript — a fetched model card quoting
 * its own chat template did exactly that — and because clients replay
 * history, every later request in the session is rejected too, permanently
 * wedging the conversation.
 *
 * The rewrite is the escape adopted upstream: fullwidth bars become ASCII
 * bars, so `<｜anything｜>` reads as `<|anything|>` — same meaning to humans
 * and models, never a reserved spelling on the wire. The rule is generic
 * (no token list): it covers DeepSeek's entire token set and any future
 * token it adds.
 *
 * Only bracketed spans are rewritten. A standalone U+FF5C in prose (CJK
 * typography uses it as an ordinary divider) is left untouched, and the walk
 * is copy-on-write: input without fullwidth-bar tokens comes back as the
 * same object graph (no allocation, no cache disturbance), and only the
 * containers on a path to a rewritten string are rebuilt — so the function
 * is safe to run over request objects that share block references with the
 * live session state.
 */

// Bracketed fullwidth-bar token: both bars U+FF5C, up to 128 inner chars
// without bars, brackets, or newlines. Token names in the wild
// (`tool▁calls▁begin`, `deepseek_image`) are short and bracket-free inside;
// excluding brackets keeps the match from spanning across content blocks.
const FULLWIDTH_TOKEN_RE = /<｜([^｜<>\n]{1,128})｜>/g

/**
 * Rewrite `<｜…｜>` tokens to `<|…|>` in every string reachable from
 * `value`. Copy-on-write: returns the same reference when nothing changed.
 */
export function sanitizeFullwidthSpecialTokens<T>(value: T): T {
  const result = rewrite(value) as T
  if (result !== value) {
    logForDebugging(
      'special-token guard: rewrote fullwidth-bar token(s) in outgoing request',
    )
  }
  return result
}

const SIGNATURE_BOUND_BLOCK_TYPES = new Set([
  'reasoning',
  'redacted_reasoning',
  'thinking',
  'redacted_thinking',
])

function rewrite(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(FULLWIDTH_TOKEN_RE, '<|$1|>')
  }
  if (Array.isArray(value)) {
    let changed = false
    const nexts = new Map<number, unknown>()
    for (let i = 0; i < value.length; i++) {
      const next = rewrite(value[i])
      if (next !== value[i]) {
        changed = true
        nexts.set(i, next)
      }
    }
    if (!changed) return value
    const out = value.slice()
    for (const [i, next] of nexts) out[i] = next
    return out
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const signatureBound =
      typeof record.type === 'string' &&
      SIGNATURE_BOUND_BLOCK_TYPES.has(record.type)
    let changed = false
    const nexts = new Map<string, unknown>()
    for (const key of Object.keys(record)) {
      // Signature-bound data must stay byte-identical or the provider rejects
      // the block (thinking text is covered by the signature).
      if (
        key === 'providerState' ||
        key === 'signature' ||
        (signatureBound &&
          (key === 'text' || key === 'thinking' || key === 'data'))
      ) {
        continue
      }
      const next = rewrite(record[key])
      if (next !== record[key]) {
        changed = true
        nexts.set(key, next)
      }
    }
    if (!changed) return value
    const out = { ...record }
    for (const [key, next] of nexts) out[key] = next
    return out
  }
  return value
}
