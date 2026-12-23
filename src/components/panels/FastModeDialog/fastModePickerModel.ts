import { getFastModeRuntimeState } from '../../../utils/fastMode.js'
import { formatDuration } from '../../../utils/format.js'
import { getModelPricingString } from '../../../utils/modelCost.js'
import { getMainLoopModel } from '../../../utils/model/model.js'

export function getFastModePickerDisplayModel() {
  const runtimeState = getFastModeRuntimeState()
  return {
    runtimeState,
    isCooldown: runtimeState.status === 'cooldown',
    pricing: getModelPricingString(getMainLoopModel()) ?? 'pricing unavailable',
  }
}

export function getFastModeCooldownDisplay(
  runtimeState: ReturnType<typeof getFastModeRuntimeState>,
): { reasonText: string; remainingText: string } | null {
  if (runtimeState.status !== 'cooldown') {
    return null
  }
  return {
    reasonText:
      runtimeState.reason === 'overloaded'
        ? 'Fast mode overloaded and is temporarily unavailable'
        : "You've hit your fast limit",
    remainingText: formatDuration(runtimeState.resetAt - Date.now(), {
      hideTrailingZeros: true,
    }),
  }
}
