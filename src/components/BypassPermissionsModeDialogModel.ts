import { gracefulShutdownSync } from '../utils/gracefulShutdown.js'
import { updateSettingsForSource } from '../utils/settings/settings.js'

export function acceptBypassPermissionsMode(): void {
  updateSettingsForSource('userSettings', {
    skipDangerousModePermissionPrompt: true,
  })
}

export function declineBypassPermissionsMode(): void {
  gracefulShutdownSync(1)
}

export function dismissBypassPermissionsMode(): void {
  gracefulShutdownSync(0)
}
