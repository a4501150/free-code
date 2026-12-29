import { describe, expect, test } from 'bun:test'
import { getSessionId, regenerateSessionId } from '../../src/bootstrap/state.js'
import { asAgentId } from '../../src/types/ids.js'
import { getAPIMetadata } from '../../src/services/api/claude.js'
import {
  agentConversationTarget,
  conversationTargetFromContext,
  getAgentTranscriptPath,
  getTranscriptPath,
} from '../../src/utils/sessionStorage.js'
import {
  createChildConversationIdentity,
  getConversationIdentity,
} from '../../src/utils/conversationIdentity.js'

describe('conversation identity and cache affinity', () => {
  test('main session uses its session id for both identity and cache affinity', () => {
    regenerateSessionId()
    const sessionId = getSessionId()
    const identity = getConversationIdentity({})
    expect(identity.conversationId).toBe(sessionId)
    expect(identity.cacheKey).toBe(sessionId)
    expect(identity.parentSessionId).toBeUndefined()
  })

  test('regular subagent uses its own id as cache affinity', () => {
    regenerateSessionId()
    const agentId = asAgentId('agent-regular')
    const identity = getConversationIdentity({ agentId })
    expect(identity.conversationId).toBe(agentId)
    expect(identity.cacheKey).toBe(agentId)
    expect(identity.parentSessionId).toBe(getSessionId())
  })

  test('forked agent inherits the parent cache key while owning its conversation id', () => {
    regenerateSessionId()
    const parent = getConversationIdentity({})
    const forkId = asAgentId('agent-fork')
    const fork = createChildConversationIdentity({
      parent,
      conversationId: forkId,
      inheritParentCacheKey: true,
    })
    expect(fork.conversationId).toBe(forkId)
    expect(fork.cacheKey).toBe(parent.cacheKey)
    expect(fork.parentSessionId).toBe(getSessionId())
  })

  test('non-fork child gets its own cache key', () => {
    regenerateSessionId()
    const parent = getConversationIdentity({})
    const agentId = asAgentId('agent-child')
    const child = createChildConversationIdentity({
      parent,
      conversationId: agentId,
      inheritParentCacheKey: false,
    })
    expect(child.cacheKey).toBe(agentId)
  })

  test('a persisted conversationIdentity wins over agentId and session fallbacks', () => {
    const explicit = {
      conversationId: asAgentId('agent-explicit'),
      parentSessionId: getSessionId(),
      cacheKey: 'shared-cache-key',
    }
    expect(
      getConversationIdentity({
        agentId: asAgentId('ignored'),
        conversationIdentity: explicit,
      }),
    ).toBe(explicit)
  })

  test('metadata uses the conversation id, not a fork-inherited cache key', () => {
    regenerateSessionId()
    const metadata = getAPIMetadata('conversation-abc')
    expect(JSON.parse(metadata.user_id).session_id).toBe('conversation-abc')
  })

  test('parent and agent transcripts never share a file path', () => {
    regenerateSessionId()
    const agentId = asAgentId('fork-1')
    const agentTarget = agentConversationTarget(agentId)
    expect(agentTarget.kind).toBe('agent')
    expect(agentTarget.kind === 'agent' && agentTarget.parentSessionId).toBe(
      getSessionId(),
    )
    expect(getAgentTranscriptPath(agentId)).not.toBe(getTranscriptPath())
    expect(getAgentTranscriptPath(agentId)).toContain(`agent-${agentId}.jsonl`)
  })

  test('background main-session child identity targets a sidechain transcript', () => {
    regenerateSessionId()
    const parent = getConversationIdentity({})
    const background = createChildConversationIdentity({
      parent,
      conversationId: asAgentId('bg-task-1'),
      inheritParentCacheKey: true,
    })
    expect(
      conversationTargetFromContext({ conversationIdentity: background }),
    ).toEqual({
      kind: 'agent',
      parentSessionId: getSessionId(),
      agentId: asAgentId('bg-task-1'),
    })
    expect(conversationTargetFromContext({})).toEqual({
      kind: 'main',
      sessionId: getSessionId(),
    })
  })
})
