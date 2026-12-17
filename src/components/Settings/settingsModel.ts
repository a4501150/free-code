import type { Diagnostic } from '../../utils/status.js'
import { buildStatusDiagnostics } from '../panels/SettingsDialog/statusModel.js'

export function loadSettingsDiagnostics(): Promise<Diagnostic[]> {
  return buildStatusDiagnostics().catch(() => [])
}
