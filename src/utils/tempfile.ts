import { createHash, randomUUID } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'

/**
 * When options.contentHash is provided, the identifier is a SHA-256 hash of it
 * (first 16 hex chars) — a path stable across process boundaries. Use that
 * when the path ends up in content sent to the Anthropic API (e.g., sandbox
 * deny lists in tool descriptions): a random UUID would change on every
 * subprocess spawn and invalidate the prompt cache prefix.
 */
export function generateTempFilePath(
  prefix: string = 'claude-prompt',
  extension: string = '.md',
  options?: { contentHash?: string },
): string {
  const id = options?.contentHash
    ? createHash('sha256')
        .update(options.contentHash)
        .digest('hex')
        .slice(0, 16)
    : randomUUID()
  return join(tmpdir(), `${prefix}-${id}${extension}`)
}
