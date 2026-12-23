import { performBackgroundPluginInstallations } from '../../services/plugins/PluginInstallationManager.js'
import type { AppState } from '../../state/AppStateStore.js'
import { checkHasTrustDialogAccepted } from '../config.js'
import { logForDebugging } from '../debug.js'
import {
  clearMarketplacesCache,
  registerSeedMarketplaces,
} from './marketplaceManager.js'
import { clearPluginCache } from './pluginLoader.js'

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

    // Register seed marketplaces (CLAUDE_CODE_PLUGIN_SEED_DIR) before diffing:
    // otherwise background install clones them, defeating the seed. If
    // registration changed state, clear caches — earlier plugin-load passes
    // (e.g. getAllMcpConfigs during REPL init) keep stale "marketplace not
    // found" results.
    const seedChanged = await registerSeedMarketplaces()
    if (seedChanged) {
      clearMarketplacesCache()
      clearPluginCache('performStartupChecks: seed marketplaces changed')
      // needsRefresh tells useManagePlugins to prompt /reload-plugins —
      // otherwise the raced "marketplace not found" load persists.
      setAppState(prev => {
        if (prev.plugins.needsRefresh) return prev
        return {
          ...prev,
          plugins: { ...prev.plugins, needsRefresh: true },
        }
      })
    }

    await performBackgroundPluginInstallations(setAppState)
  } catch (error) {
    // Even if something fails here, don't block startup
    logForDebugging(
      `Error initiating background plugin installations: ${error}`,
    )
  }
}
