import { saveCurrentProjectConfig } from '../utils/config.js'

export function recordClaudeMdExternalIncludesDecision(
  approved: boolean,
): void {
  saveCurrentProjectConfig(current => ({
    ...current,
    hasClaudeMdExternalIncludesApproved: approved,
    hasClaudeMdExternalIncludesWarningShown: true,
  }))
}
