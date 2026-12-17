import { resetCostState } from '../../bootstrap/state.js'
import type { LocalJSXCommandContext } from '../../commands.js'
import { refreshPolicyLimits } from '../../services/policyLimits/index.js'
import { stripSignatureBlocks } from '../../utils/messages.js'
import {
  checkAndDisableAutoModeIfNeeded,
  checkAndDisableBypassPermissionsIfNeeded,
  resetAutoModeGateCheck,
  resetBypassPermissionsCheck,
} from '../../utils/permissions/bypassPermissionsKillswitch.js'
import { resetUserCache } from '../../utils/user.js'

export function handlePostLogin(
  success: boolean,
  context: LocalJSXCommandContext,
): void {
  context.onChangeAPIKey()
  context.setMessages(stripSignatureBlocks)
  if (success) {
    resetCostState()
    void refreshPolicyLimits()
    resetUserCache()
    resetBypassPermissionsCheck()
    const appState = context.getAppState()
    void checkAndDisableBypassPermissionsIfNeeded(
      appState.toolPermissionContext,
      context.setAppState,
    )
    resetAutoModeGateCheck()
    void checkAndDisableAutoModeIfNeeded(
      appState.toolPermissionContext,
      context.setAppState,
      appState.fastMode,
    )
    context.setAppState(prev => ({
      ...prev,
      authVersion: prev.authVersion + 1,
    }))
  }
}
