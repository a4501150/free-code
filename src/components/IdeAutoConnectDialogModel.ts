import { isSupportedTerminal } from '../utils/ide.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../utils/settings/settings.js'

export function setIdeAutoConnectEnabled(enabled: boolean): void {
  updateSettingsForSource('userSettings', { autoConnectIde: enabled })
}

export function shouldShowAutoConnectDialog(): boolean {
  return false
}

export function shouldShowDisableAutoConnectDialog(): boolean {
  return !isSupportedTerminal() && getInitialSettings().autoConnectIde === true
}
