import { LOGIN_METHODS } from '../services/oauth/logins/index.js'

export type LoginFlowChoice = 'claude' | 'codex' | 'antigravity'

export function getLoginMethodOptions(): Array<{
  kind: LoginFlowChoice
  label: string
  description: string
}> {
  return LOGIN_METHODS.map(method => ({
    kind: method.kind as LoginFlowChoice,
    label: method.label,
    description: method.description,
  }))
}

export function resolveLoginFlowChoice(value: string): LoginFlowChoice {
  return value === 'codex' || value === 'antigravity' ? value : 'claude'
}
