import type { AppState } from '../../state/AppStateStore.js'
import {
  clearFastModeCooldown,
  getFastModeUnavailableReason,
  isFastModeSupportedByModel,
  setUserFastModeSetting,
} from '../../utils/fastMode.js'
import { getModelPricingString } from '../../utils/modelCost.js'
import { getMainLoopModel, type ModelSetting } from '../../utils/model/model.js'

/**
 * Persists the current model's fast-mode toggle and updates the session flag.
 * Returns an error string when fast mode is enabled on a model that does not
 * declare `supportsFastMode` — no implicit model switch happens.
 */
export function applyFastMode(
  enable: boolean,
  model: ModelSetting,
  setAppState: (f: (prev: AppState) => AppState) => void,
): string | null {
  clearFastModeCooldown()
  if (enable && !isFastModeSupportedByModel(model)) {
    return 'Current model does not support fast mode'
  }
  setUserFastModeSetting(model, enable)
  setAppState(prev => ({ ...prev, fastMode: enable }))
  return null
}

export type FastModeShortcutOutcome =
  | { ok: false; message: string }
  | { ok: true; enabled: boolean; pricing: string | null }

export async function handleFastModeShortcut(
  enable: boolean,
  getAppState: () => AppState,
  setAppState: (f: (prev: AppState) => AppState) => void,
): Promise<FastModeShortcutOutcome> {
  const unavailableReason = getFastModeUnavailableReason()
  if (unavailableReason) {
    return { ok: false, message: `Fast mode unavailable: ${unavailableReason}` }
  }

  const { mainLoopModel } = getAppState()
  const error = applyFastMode(enable, mainLoopModel, setAppState)
  if (error) {
    return { ok: false, message: error }
  }

  if (enable) {
    return {
      ok: true,
      enabled: true,
      pricing:
        getModelPricingString(getMainLoopModel()) ?? 'pricing unavailable',
    }
  }

  return { ok: true, enabled: false, pricing: null }
}
