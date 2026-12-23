import type { QuerySource } from 'src/constants/querySource.js'

// Analytics category for the agent run (built-in vs custom pattern).
export function getQuerySourceForAgent(
  agentType: string | undefined,
  isBuiltInAgent: boolean,
): QuerySource {
  if (isBuiltInAgent) {
    return agentType ? `agent:builtin:${agentType}` : 'agent:default'
  } else {
    return 'agent:custom'
  }
}

export function getQuerySourceForREPL(): QuerySource {
  return 'repl_main_thread'
}
