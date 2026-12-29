import { useCallback } from 'react'
import { useKeybinding } from '../keybindings/useKeybinding.js'
import {
  useAppState,
  useAppStateStore,
  useSetAppState,
} from '../state/AppState.js'
import {
  backgroundAll,
  hasForegroundTasks,
} from '../tasks/LocalShellTask/LocalShellTask.js'
import { isBackgroundTasksEnabled } from '../utils/backgroundTasks.js'

/**
 * Ctrl+B backgrounds foreground shell/agent tasks. Only claims the keybinding
 * while a foreground task exists, so readline backward-char works at an idle
 * prompt.
 */
export function TaskBackgroundKeybinding(): null {
  const setAppState = useSetAppState()
  const appStateStore = useAppStateStore()

  const handleBackground = useCallback(() => {
    if (!isBackgroundTasksEnabled()) {
      return
    }
    if (hasForegroundTasks(appStateStore.getState())) {
      backgroundAll(() => appStateStore.getState(), setAppState)
    }
  }, [setAppState, appStateStore])

  const hasForeground = useAppState(hasForegroundTasks)
  useKeybinding('task:background', handleBackground, {
    context: 'Task',
    isActive: hasForeground,
  })

  return null
}
