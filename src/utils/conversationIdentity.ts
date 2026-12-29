import { getSessionId } from '../bootstrap/state.js'
import type { AgentId, SessionId } from '../types/ids.js'

/**
 * Conversation identity is separate from provider cache affinity:
 * - conversationId keys the transcript/thread and metadata.
 * - cacheKey is the affinity key sent to providers (session-id headers,
 *   prompt_cache_key, Vertex/Gemini session fields).
 *
 * A forked agent keeps the parent's cacheKey so its inherited prefix reads
 * the parent's prompt cache, while still owning a unique conversationId and
 * transcript. Regular subagents change both prompt and tools, so they use
 * their own cacheKey.
 */
export type ConversationIdentity = {
  conversationId: SessionId | AgentId
  parentSessionId?: SessionId
  cacheKey: string
}

export type ConversationIdentitySource = {
  conversationIdentity?: ConversationIdentity
  agentId?: AgentId
}

export function getConversationIdentity(
  source: ConversationIdentitySource,
): ConversationIdentity {
  if (source.conversationIdentity) return source.conversationIdentity
  if (source.agentId) {
    return {
      conversationId: source.agentId,
      parentSessionId: getSessionId(),
      cacheKey: source.agentId,
    }
  }
  const sessionId = getSessionId()
  return { conversationId: sessionId, cacheKey: sessionId }
}

export function createChildConversationIdentity({
  parent,
  conversationId,
  inheritParentCacheKey,
}: {
  parent: ConversationIdentity
  conversationId: SessionId | AgentId
  inheritParentCacheKey: boolean
}): ConversationIdentity {
  return {
    conversationId,
    parentSessionId: getSessionId(),
    cacheKey: inheritParentCacheKey ? parent.cacheKey : String(conversationId),
  }
}
