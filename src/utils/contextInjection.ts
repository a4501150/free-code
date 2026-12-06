import type { Message } from '../types/message.js'
import { createUserMessage } from './messages.js'
import { isHumanTurn } from './messagePredicates.js'

/**
 * The exact content of the user-context system reminder that prependUserContext
 * sends. Kept separate so the REPL can render the same block without going
 * through the request path — the bytes must stay identical or the attribution
 * fingerprint over the first API user message changes.
 */
export function formatUserContextMessageContent(context: {
  [k: string]: string
}): string | null {
  if (Object.entries(context).length === 0) {
    return null
  }

  return `<system-reminder type="session_context">\n\nAs you answer the user's questions, you can use the following context:\n\n${Object.entries(
    context,
  )
    .map(([key, value]) => `# ${key}\n${value}`)
    .join('\n')}

IMPORTANT: this context may or may not be relevant to your tasks. You should not respond to this context unless it is highly relevant to your task.\n</system-reminder>\n`
}

export function prependUserContext(
  messages: Message[],
  context: { [k: string]: string },
): Message[] {
  if (process.env.NODE_ENV === 'test') {
    return messages
  }

  const content = formatUserContextMessageContent(context)
  if (content === null) {
    return messages
  }

  return [
    createUserMessage({ content, isMeta: true, isUserContext: true }),
    ...messages,
  ]
}

/**
 * Inserts the session-context message ahead of the first real user message —
 * after the session-context attachment group (session guidance, git
 * instructions, catalog pointers, listings), not at index 0: the group frames
 * the question and reads first. Anchoring on the first real user message
 * rather than on the group keeps the position byte-stable across turns even
 * when the group is absent (subagent seeds, post-compaction re-announce);
 * the head rows are immutable between compactions, so the anchor resolves to
 * the same index on every request. reorderAttachmentsForAPI bubbles the group
 * above the isUserContext stop either way, so the request reads: group,
 * context facts, user message.
 */
export function insertUserContextFromSnapshot(
  messages: Message[],
  snapshotContent: string,
): Message[] {
  if (process.env.NODE_ENV === 'test') {
    return messages
  }

  const contextMessage = createUserMessage({
    content: snapshotContent,
    isMeta: true,
    isUserContext: true,
  })
  const firstRealUser = messages.findIndex(
    m => isHumanTurn(m) && m.isUserContext !== true,
  )
  if (firstRealUser === -1) {
    return [contextMessage, ...messages]
  }
  return [
    ...messages.slice(0, firstRealUser),
    contextMessage,
    ...messages.slice(firstRealUser),
  ]
}
