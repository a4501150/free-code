export type EffortLevel = 'low' | 'medium' | 'high' | 'max' | 'xhigh'

export type Options = Record<string, unknown>

export type SessionMutationOptions = {
  dir?: string
}

export type ListSessionsOptions = SessionMutationOptions & {
  limit?: number
  offset?: number
}
