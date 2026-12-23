import type { AppState } from '../state/AppStateStore.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from './settings/settings.js'
import type { ThemeSetting } from './theme.js'

export function getInitialThemeSetting(): ThemeSetting {
  return getInitialSettings().theme ?? 'dark'
}

export function saveThemeSetting(setting: ThemeSetting): void {
  updateSettingsForSource('userSettings', { theme: setting })
}

export function saveSyntaxHighlightingDisabledPreference(
  disabled: boolean,
): void {
  updateSettingsForSource('userSettings', {
    syntaxHighlightingDisabled: disabled,
  })
}

export function applySyntaxHighlightingDisabledToState(
  disabled: boolean,
): (prev: AppState) => AppState {
  return prev => ({
    ...prev,
    settings: { ...prev.settings, syntaxHighlightingDisabled: disabled },
  })
}
