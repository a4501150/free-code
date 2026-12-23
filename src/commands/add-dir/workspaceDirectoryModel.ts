import chalk from 'chalk'
import {
  getAdditionalDirectoriesForClaudeMd,
  setAdditionalDirectoriesForClaudeMd,
} from '../../bootstrap/state.js'
import type { AppState } from '../../state/AppStateStore.js'
import {
  applyPermissionUpdate,
  persistPermissionUpdate,
} from '../../utils/permissions/PermissionUpdate.js'
import type { PermissionUpdateDestination } from '../../utils/permissions/PermissionUpdateSchema.js'

export function addDirectoryToWorkspace({
  path,
  remember,
  getAppState,
  setAppState,
}: {
  path: string
  remember: boolean
  getAppState: () => AppState
  setAppState: (update: (prev: AppState) => AppState) => void
}): string {
  const destination: PermissionUpdateDestination = remember
    ? 'localSettings'
    : 'session'

  const permissionUpdate = {
    type: 'addDirectories' as const,
    directories: [path],
    destination,
  }

  const latestAppState = getAppState()
  const updatedContext = applyPermissionUpdate(
    latestAppState.toolPermissionContext,
    permissionUpdate,
  )
  setAppState(prev => ({
    ...prev,
    toolPermissionContext: updatedContext,
  }))

  // Bootstrap state is the source of truth for session-only dirs; persisted
  // dirs are picked up via the settings subscription, but we set eagerly
  // here to avoid a race when the user acts immediately.
  const currentDirs = getAdditionalDirectoriesForClaudeMd()
  if (!currentDirs.includes(path)) {
    setAdditionalDirectoriesForClaudeMd([...currentDirs, path])
  }

  let message: string

  if (remember) {
    try {
      persistPermissionUpdate(permissionUpdate)
      message = `Added ${chalk.bold(path)} as a working directory and saved to local settings`
    } catch (error) {
      message = `Added ${chalk.bold(path)} as a working directory. Failed to save to local settings: ${error instanceof Error ? error.message : 'Unknown error'}`
    }
  } else {
    message = `Added ${chalk.bold(path)} as a working directory for this session`
  }

  return `${message} ${chalk.dim('· /permissions to manage')}`
}
