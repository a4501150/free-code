import type { ToolPermissionContext } from '../../Tool.js'
import type { PermissionMode } from './PermissionMode.js'
import {
  isBypassPermissionsModeDisabled,
  transitionPermissionMode,
} from './permissionSetup.js'

/**
 * Determines the next permission mode when cycling through modes with Shift+Tab.
 */
export function getNextPermissionMode(
  toolPermissionContext: ToolPermissionContext,
): PermissionMode {
  switch (toolPermissionContext.mode) {
    case 'default':
      return 'acceptEdits'

    case 'acceptEdits':
      return 'plan'

    case 'plan':
      // Bypass is part of the cycle: the Shift+Tab keypress is itself a
      // deliberate user action, so the launch-flag gate does not apply here.
      if (!isBypassPermissionsModeDisabled()) {
        return 'bypassPermissions'
      }
      return 'default'

    case 'bypassPermissions':
      return 'default'

    case 'dontAsk':
      // Not exposed in UI cycle yet, but return default if somehow reached
      return 'default'

    default:
      // Covers any future modes — always fall back to default
      return 'default'
  }
}

/**
 * Computes the next permission mode and prepares the context for it.
 */
export function cyclePermissionMode(
  toolPermissionContext: ToolPermissionContext,
): { nextMode: PermissionMode; context: ToolPermissionContext } {
  const nextMode = getNextPermissionMode(toolPermissionContext)
  let context = transitionPermissionMode(
    toolPermissionContext.mode,
    nextMode,
    toolPermissionContext,
  )
  // Entering bypass without the launch flag (Shift+Tab is enough now) must
  // still look bypass-capable to the readers of this flag — the live
  // settings-change kick-out and the SDK set_permission_mode gate — or they
  // would silently ignore a session sitting in bypass.
  if (
    nextMode === 'bypassPermissions' &&
    !context.isBypassPermissionsModeAvailable
  ) {
    context = { ...context, isBypassPermissionsModeAvailable: true }
  }
  return { nextMode, context }
}
