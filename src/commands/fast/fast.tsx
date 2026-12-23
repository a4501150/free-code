import * as React from 'react'
import type {
  CommandResultDisplay,
  LocalJSXCommandContext,
} from '../../commands.js'
import { FastModePicker as FastModePickerPanel } from '../../components/panels/FastModeDialog/FastModePicker.js'
import { getFastIconString } from '../../components/FastIcon.js'
import { useAppState, useSetAppState } from '../../state/AppState.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import {
  getFastModeUnavailableReason,
  prefetchFastModeStatus,
} from '../../utils/fastMode.js'
import {
  applyFastMode,
  handleFastModeShortcut,
} from './fastModeCommandModel.js'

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
    const outcome = await handleFastModeShortcut(
      arg === 'on',
      context.getAppState,
      context.setAppState,
    )
    let result: string
    if (!outcome.ok) {
      result = outcome.message
    } else if (outcome.enabled) {
      result = `${getFastIconString(true)} Fast mode ON · ${outcome.pricing}`
    } else {
      result = 'Fast mode OFF'
    }
    onDone(result)
    return null
  }

  const unavailableReason = getFastModeUnavailableReason()
  return (
    <FastModePicker onDone={onDone} unavailableReason={unavailableReason} />
  )
}
