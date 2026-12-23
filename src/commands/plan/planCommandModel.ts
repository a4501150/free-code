import { handlePlanModeTransition } from '../../bootstrap/state.js'
import type { AppState } from '../../state/AppStateStore.js'
import { getExternalEditor } from '../../utils/editor.js'
import { toIDEDisplayName } from '../../utils/ide.js'
import { applyPermissionUpdate } from '../../utils/permissions/PermissionUpdate.js'
import { prepareContextForPlanMode } from '../../utils/permissions/permissionSetup.js'
import { getPlan, getPlanFilePath } from '../../utils/plans.js'
import { editFileInEditor } from '../../utils/promptEditor.js'

export function enterPlanMode(
  getAppState: () => AppState,
  setAppState: (update: (prev: AppState) => AppState) => void,
): void {
  const currentMode = getAppState().toolPermissionContext.mode
  handlePlanModeTransition(currentMode, 'plan')
  setAppState(prev => ({
    ...prev,
    toolPermissionContext: applyPermissionUpdate(
      prepareContextForPlanMode(prev.toolPermissionContext),
      { type: 'setMode', mode: 'plan', destination: 'session' },
    ),
  }))
}

export function getPlanSnapshot(): {
  planContent: string | null
  planPath: string
} {
  return { planContent: getPlan(), planPath: getPlanFilePath() }
}

export async function openPlanInEditor(
  planPath: string,
): Promise<{ ok: boolean; message: string }> {
  const result = await editFileInEditor(planPath)
  if (result.error) {
    return {
      ok: false,
      message: `Failed to open plan in editor: ${result.error}`,
    }
  }
  return { ok: true, message: `Opened plan in editor: ${planPath}` }
}

export function getPlanEditorName(): string | undefined {
  const editor = getExternalEditor()
  return editor ? toIDEDisplayName(editor) : undefined
}
