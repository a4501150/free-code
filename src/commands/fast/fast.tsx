import * as React from 'react'
import type {
  CommandResultDisplay,
  LocalJSXCommandContext,
} from '../../commands.js'
import { FastModePicker as FastModePickerPanel } from '../../components/panels/FastModeDialog/FastModePicker.js'
import { getFastIconString } from '../../components/FastIcon.js'
import { useAppState, useSetAppState } from '../../state/AppState.js'
import type { AppState } from '../../state/AppStateStore.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import {
  clearFastModeCooldown,
  getFastModeUnavailableReason,
  isFastModeSupportedByModel,
  prefetchFastModeStatus,
  setUserFastModeSetting,
} from '../../utils/fastMode.js'
import { getModelPricingString } from '../../utils/modelCost.js'
import { getMainLoopModel, type ModelSetting } from '../../utils/model/model.js'

/**
 * Persists the current model's fast-mode toggle and updates the session flag.
 * Returns an error string when fast mode is enabled on a model that does not
 * declare `supportsFastMode` — no implicit model switch happens.
 */
function applyFastMode(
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

/**
 * REPL host adapter for the fast mode picker: reads the model and fast mode
 * flag from the app store and wires the store writes behind typed callbacks
 * for the host-agnostic panel.
 */
export function FastModePicker({
  onDone,
  unavailableReason,
}: {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  unavailableReason: string | null
}): React.ReactNode {
  const model = useAppState(s => s.mainLoopModel)
  const initialFastMode = useAppState(s => s.fastMode)
  const setAppState = useSetAppState()
  return (
    <FastModePickerPanel
      onDone={onDone}
      unavailableReason={unavailableReason}
      model={model}
      initialFastMode={initialFastMode}
      onApplyFastMode={(enable: boolean) =>
        applyFastMode(enable, model, setAppState)
      }
      onSetFastModeOff={() =>
        setAppState(prev => ({ ...prev, fastMode: false }))
      }
    />
  )
}

async function handleFastModeShortcut(
  enable: boolean,
  getAppState: () => AppState,
  setAppState: (f: (prev: AppState) => AppState) => void,
): Promise<string> {
  const unavailableReason = getFastModeUnavailableReason()
  if (unavailableReason) {
    return `Fast mode unavailable: ${unavailableReason}`
  }

  const { mainLoopModel } = getAppState()
  const error = applyFastMode(enable, mainLoopModel, setAppState)
  if (error) {
    return error
  }

  if (enable) {
    const fastIcon = getFastIconString(true)
    const pricing =
      getModelPricingString(getMainLoopModel()) ?? 'pricing unavailable'
    return `${fastIcon} Fast mode ON · ${pricing}`
  } else {
    return `Fast mode OFF`
  }
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: LocalJSXCommandContext,
  args?: string,
): Promise<React.ReactNode | null> {
  // Fetch org fast mode status before showing the picker. We must know
  // whether the org has disabled fast mode before allowing any toggle.
  // If a startup prefetch is already in flight, this awaits it.
  await prefetchFastModeStatus()

  const arg = args?.trim().toLowerCase()
  if (arg === 'on' || arg === 'off') {
    const result = await handleFastModeShortcut(
      arg === 'on',
      context.getAppState,
      context.setAppState,
    )
    onDone(result)
    return null
  }

  const unavailableReason = getFastModeUnavailableReason()
  return (
    <FastModePicker onDone={onDone} unavailableReason={unavailableReason} />
  )
}
