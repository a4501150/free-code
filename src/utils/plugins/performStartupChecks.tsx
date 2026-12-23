import { performBackgroundPluginInstallations } from '../../services/plugins/PluginInstallationManager.js'
import type { AppState } from '../../state/AppStateStore.js'
import { checkHasTrustDialogAccepted } from '../config.js'
import { logForDebugging } from '../debug.js'

type SetAppState = (f: (prevState: AppState) => AppState) => void

// Background-install marketplaces/plugins from trusted sources without
// blocking startup; progress rides AppState.
// SECURITY: only called from REPL.tsx after the "trust this folder" dialog,
// so malicious repos can't auto-install plugins without user consent.
export async function performStartupChecks(
  setAppState: SetAppState,
): Promise<void> {
  logForDebugging('performStartupChecks called')

  if (!checkHasTrustDialogAccepted()) {
    logForDebugging(
      'Trust not accepted for current directory - skipping plugin installations',
    )
    return
  }

  try {
    logForDebugging('Starting background plugin installations')

    await performBackgroundPluginInstallations(setAppState)
  } catch (error) {
    // Even if something fails here, don't block startup
    logForDebugging(
      `Error initiating background plugin installations: ${error}`,
    )
  }
}
