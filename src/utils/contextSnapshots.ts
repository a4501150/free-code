import type { AttachmentMessage } from '../types/message.js'
import {
  contextToOrderedEntries,
  createAttachmentMessage,
  type Attachment,
  type UserContextDomain,
} from './attachments.js'
import { formatUserContextMessageContent } from './contextInjection.js'

export function buildUserContextSnapshotAttachment(
  domain: UserContextDomain,
  context: { [k: string]: string },
): Extract<Attachment, { type: 'user_context_snapshot' }> | null {
  const rendered = formatUserContextMessageContent(context)
  if (!rendered) return null
  return {
    type: 'user_context_snapshot',
    domain,
    renderedContent: rendered,
    entries: contextToOrderedEntries(context),
  }
}

/**
 * Builds one fresh user_context_snapshot attachment per canonical domain:
 * memories, system, env. Shared by session handover (session B seed) and the
 * query loop so the bytes and ordering stay identical.
 */
export function createUserContextSnapshotAttachments({
  userContext,
  systemContext,
  env,
}: {
  userContext: { [k: string]: string }
  systemContext: { [k: string]: string }
  env: string
}): AttachmentMessage[] {
  const domains: Array<{
    domain: UserContextDomain
    context: { [k: string]: string }
  }> = [
    { domain: 'memories', context: userContext },
    { domain: 'system', context: systemContext },
    { domain: 'env', context: { env } },
  ]
  const messages: AttachmentMessage[] = []
  for (const { domain, context } of domains) {
    const attachment = buildUserContextSnapshotAttachment(domain, context)
    if (!attachment) continue
    messages.push(createAttachmentMessage(attachment))
  }
  return messages
}
