import {
  calculateTokenWarningState,
  isAutoCompactEnabled,
} from '../services/compact/autoCompact.js'

export type TokenWarningDisplay =
  | { kind: 'hidden' }
  | { kind: 'auto-compact'; label: string }
  | { kind: 'low-context'; percentLeft: number; color: 'error' | 'warning' }

export function getTokenWarningDisplay({
  tokenUsage,
  model,
  suppressWarning,
}: {
  tokenUsage: number
  model: string
  suppressWarning: boolean
}): TokenWarningDisplay {
  const { percentLeft, isAboveWarningThreshold, isAboveErrorThreshold } =
    calculateTokenWarningState(tokenUsage, model)

  if (!isAboveWarningThreshold || suppressWarning) {
    return { kind: 'hidden' }
  }

  if (isAutoCompactEnabled()) {
    return { kind: 'auto-compact', label: `${percentLeft}% until auto-compact` }
  }

  return {
    kind: 'low-context',
    percentLeft,
    color: isAboveErrorThreshold ? 'error' : 'warning',
  }
}
