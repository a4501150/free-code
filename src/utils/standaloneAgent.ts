/**
 * Standalone agent utilities for sessions with custom names/colors
 * (set via /rename and /color).
 */

import type { AppState } from '../state/AppStateStore.js'

export function getStandaloneAgentName(appState: AppState): string | undefined {
  return appState.standaloneAgentContext?.name
}
