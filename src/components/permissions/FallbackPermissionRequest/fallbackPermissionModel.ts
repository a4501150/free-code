import { getOriginalCwd } from '../../../bootstrap/state.js'
import { splitMcpDisplayName } from '../../../services/mcp/mcpStringUtils.js'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'

export type FallbackToolDisplayInfo = {
  userFacingName: string
  isMcp: boolean
}

export function parseFallbackToolDisplayName(
  originalUserFacingName: string,
): FallbackToolDisplayInfo {
  const { base, isMcp } = splitMcpDisplayName(originalUserFacingName)
  return { userFacingName: base, isMcp }
}

export function getFallbackOriginalCwd(): string {
  return getOriginalCwd()
}

export function buildAllowToolRuleUpdate(toolName: string): PermissionUpdate {
  return {
    type: 'addRules',
    rules: [{ toolName }],
    behavior: 'allow',
    destination: 'localSettings',
  }
}
