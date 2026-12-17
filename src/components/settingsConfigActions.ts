import { applyServerDisconnected } from '../services/mcp/utils.js'
import type { AppState } from '../state/AppStateStore.js'
import { transitionPlanAutoMode } from '../utils/permissions/permissionSetup.js'
import type { AppStateSettingsPatch } from './panels/SettingsDialog/Config.js'

export type ConfigMutableStateSnapshot = Pick<
  AppState,
  | 'mainLoopModel'
  | 'mainLoopModelForSession'
  | 'verbose'
  | 'thinkingEnabled'
  | 'promptSuggestionEnabled'
  | 'isBriefOnly'
  | 'settings'
>

export function snapshotConfigMutableState(
  state: AppState,
): ConfigMutableStateSnapshot {
  return {
    mainLoopModel: state.mainLoopModel,
    mainLoopModelForSession: state.mainLoopModelForSession,
    verbose: state.verbose,
    thinkingEnabled: state.thinkingEnabled,
    promptSuggestionEnabled: state.promptSuggestionEnabled,
    isBriefOnly: state.isBriefOnly,
    settings: state.settings,
  }
}

export function serverDisconnectedUpdate(
  serverName: string,
  clientType: 'needs-auth' | 'failed',
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    mcp: applyServerDisconnected(prev.mcp, serverName, clientType),
  })
}

export function mainModelChangeUpdate(
  value: string | null,
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    mainLoopModel: value,
    mainLoopModelForSession: null,
  })
}

export function verboseChangeUpdate(
  value: boolean,
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    verbose: value,
  })
}

export function appStateSettingsPatchUpdate(
  patch: AppStateSettingsPatch,
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    settings: { ...prev.settings, ...patch },
  })
}

export function thinkingEnabledChangeUpdate(
  enabled: boolean,
): (prev: AppState) => AppState {
  return prev => ({ ...prev, thinkingEnabled: enabled })
}

export function promptSuggestionChangeUpdate(
  enabled: boolean,
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    promptSuggestionEnabled: enabled,
  })
}

export function briefOnlyChangeUpdate(
  isBriefOnly: boolean,
): (prev: AppState) => AppState {
  return prev => {
    if (prev.isBriefOnly === isBriefOnly) return prev
    return { ...prev, isBriefOnly }
  }
}

// Internal writes suppress the file watcher, so applySettingsChange won't
// fire. The panel calls this after toggling useAutoModeDuringPlan so
// mid-plan toggles take effect immediately.
export function reconcilePlanAutoModeUpdate(): (prev: AppState) => AppState {
  return prev => {
    const next = transitionPlanAutoMode(prev.toolPermissionContext)
    if (next === prev.toolPermissionContext) return prev
    return { ...prev, toolPermissionContext: next }
  }
}

// Escape-revert: batch-restore all possibly-touched fields to the mount-time
// snapshot.
export function revertAppStateUpdate(
  initial: ConfigMutableStateSnapshot,
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    mainLoopModel: initial.mainLoopModel,
    mainLoopModelForSession: initial.mainLoopModelForSession,
    verbose: initial.verbose,
    thinkingEnabled: initial.thinkingEnabled,
    promptSuggestionEnabled: initial.promptSuggestionEnabled,
    isBriefOnly: initial.isBriefOnly,
    settings: initial.settings,
    // Reconcile auto-mode state after useAutoModeDuringPlan revert —
    // the onChange handler may have activated/deactivated auto mid-plan.
    toolPermissionContext: transitionPlanAutoMode(prev.toolPermissionContext),
  })
}
