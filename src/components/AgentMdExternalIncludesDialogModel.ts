import { saveCurrentProjectConfig } from '../utils/config.js'

export function recordAgentMdExternalIncludesDecision(approved: boolean): void {
  saveCurrentProjectConfig(current => ({
    ...current,
    hasAgentMdExternalIncludesApproved: approved,
    hasAgentMdExternalIncludesWarningShown: true,
  }))
}
