import { handlePlanModeTransition } from '../../../bootstrap/state.js'
import type { PermissionMode } from '../../../utils/permissions/PermissionMode.js'
import type { ToolUseConfirm } from '../PermissionRequest.js'

export function acceptEnterPlanMode({
  currentMode,
  toolUseConfirm,
  onDone,
}: {
  currentMode: PermissionMode
  toolUseConfirm: ToolUseConfirm
  onDone: () => void
}): void {
  handlePlanModeTransition(currentMode, 'plan')
  onDone()
  toolUseConfirm.onAllow({}, [
    { type: 'setMode', mode: 'plan', destination: 'session' },
  ])
}

export function rejectEnterPlanMode({
  toolUseConfirm,
  onDone,
  onReject,
}: {
  toolUseConfirm: ToolUseConfirm
  onDone: () => void
  onReject: () => void
}): void {
  onDone()
  onReject()
  toolUseConfirm.onReject()
}
