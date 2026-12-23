import {
  AuthenticationCancelledError,
  performMCPOAuthFlow,
} from '../../services/mcp/auth.js'
import type { AgentMcpServerInfo } from './types.js'

export async function authenticateAgentMcpServer(
  agentServer: AgentMcpServerInfo,
  onAuthorizationUrl: (url: string) => void,
  signal: AbortSignal,
): Promise<
  { ok: true } | { ok: false; cancelled: true } | { ok: false; message: string }
> {
  if (!agentServer.needsAuth || !agentServer.url) {
    return { ok: false, cancelled: true }
  }

  try {
    const tempConfig = {
      type: agentServer.transport as 'http' | 'sse',
      url: agentServer.url,
    }

    await performMCPOAuthFlow(
      agentServer.name,
      tempConfig,
      onAuthorizationUrl,
      signal,
    )

    return { ok: true }
  } catch (err) {
    // Don't show error if it was a cancellation
    if (
      err instanceof Error &&
      !(err instanceof AuthenticationCancelledError)
    ) {
      return { ok: false, message: err.message }
    }
    return { ok: false, cancelled: true }
  }
}
