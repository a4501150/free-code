import chalk from 'chalk'
import * as React from 'react'
import type { CommandResultDisplay } from '../../commands.js'
import { ModelPicker } from '../../components/ModelPicker.js'
import { COMMON_HELP_ARGS, COMMON_INFO_ARGS } from '../../constants/xml.js'
import { useAppState, useSetAppState } from '../../state/AppState.js'
import type { LocalJSXCommandCall } from '../../types/command.js'
import {
  convertEffortValueToLevel,
  type EffortLevel,
  resolveAppliedEffort,
} from '../../utils/effort.js'
import { isBilledAsExtraUsage } from '../../utils/extraUsage.js'
import {
  clearFastModeCooldown,
  getInitialFastModeSetting,
  isFastModeAvailable,
  isFastModeSupportedByModel,
} from '../../utils/fastMode.js'
import {
  getModelSetting,
  parseUserSpecifiedModel,
  renderDefaultModelSetting,
} from '../../utils/model/model.js'
import { validateModel } from '../../utils/model/validateModel.js'

function ModelPickerWrapper({
  onDone,
}: {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}): React.ReactNode {
  const mainLoopModel = useAppState(s => s.mainLoopModel)
  const mainLoopModelForSession = useAppState(s => s.mainLoopModelForSession)
  const isFastMode = useAppState(s => s.fastMode)
  const setAppState = useSetAppState()

  function handleCancel(): void {
    const displayModel = renderModelLabel(mainLoopModel)
    onDone(`Kept model as ${chalk.bold(displayModel)}`, {
      display: 'system',
    })
  }

  function handleSelect(model: string, effort: EffortLevel | undefined): void {
    // Fast mode follows the model: re-init from the new model's entry.
    clearFastModeCooldown()
    const nextFastMode = getInitialFastModeSetting(model)
    setAppState(prev => ({
      ...prev,
      mainLoopModel: model,
      mainLoopModelForSession: null,
      fastMode: nextFastMode,
    }))

    let message = `Set model to ${chalk.bold(renderModelLabel(model))}`
    if (effort !== undefined) {
      message += ` with ${chalk.bold(effort)} effort`
    }

    let wasFastModeToggledOn = undefined
    if (nextFastMode) {
      message += ` · Fast mode ON`
      wasFastModeToggledOn = true
    } else if (isFastMode) {
      wasFastModeToggledOn = false
    }

    if (isBilledAsExtraUsage(model, wasFastModeToggledOn === true)) {
      message += ` · Billed as extra usage`
    }

    if (wasFastModeToggledOn === false) {
      // Fast mode was toggled off, show suffix after extra usage billing
      message += ` · Fast mode OFF`
    }

    onDone(message)
  }

  return (
    <ModelPicker
      initial={mainLoopModel}
      sessionModel={mainLoopModelForSession}
      onSelect={handleSelect}
      onCancel={handleCancel}
      isStandaloneCommand
      showFastModeNotice={
        isFastMode &&
        isFastModeSupportedByModel(mainLoopModel) &&
        isFastModeAvailable()
      }
    />
  )
}

function SetModelAndClose({
  args,
  onDone,
}: {
  args: string
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}): React.ReactNode {
  const isFastMode = useAppState(s => s.fastMode)
  const setAppState = useSetAppState()
  const model = args === 'default' ? null : args

  React.useEffect(() => {
    async function handleModelChange(): Promise<void> {
      if (!model) {
        onDone('No default model. Run /model to pick a configured model.', {
          display: 'system',
        })
        return
      }

      try {
        // Validate the raw user input directly so custom model names keep their
        // original casing during validation.
        const { valid, error } = await validateModel(model)

        if (valid) {
          setModel(model)
        } else {
          onDone(error || `Model '${model}' not found`, {
            display: 'system',
          })
        }
      } catch (error) {
        onDone(`Failed to validate model: ${(error as Error).message}`, {
          display: 'system',
        })
      }
    }

    function setModel(modelValue: string | null): void {
      // Fast mode follows the model: re-init from the new model's entry.
      clearFastModeCooldown()
      const nextFastMode = getInitialFastModeSetting(modelValue)
      setAppState(prev => ({
        ...prev,
        mainLoopModel: modelValue,
        mainLoopModelForSession: null,
        fastMode: nextFastMode,
      }))
      let message = `Set model to ${chalk.bold(renderModelLabel(modelValue))}`

      let wasFastModeToggledOn = undefined
      if (nextFastMode) {
        message += ` · Fast mode ON`
        wasFastModeToggledOn = true
      } else if (isFastMode) {
        wasFastModeToggledOn = false
      }

      if (isBilledAsExtraUsage(modelValue, wasFastModeToggledOn === true)) {
        message += ` · Billed as extra usage`
      }

      if (wasFastModeToggledOn === false) {
        // Fast mode was toggled off, show suffix after extra usage billing
        message += ` · Fast mode OFF`
      }

      onDone(message)
    }

    void handleModelChange()
  }, [model, onDone, setAppState])

  return null
}

function ShowModelAndClose({
  onDone,
}: {
  onDone: (result?: string) => void
}): React.ReactNode {
  const mainLoopModel = useAppState(s => s.mainLoopModel)
  const mainLoopModelForSession = useAppState(s => s.mainLoopModelForSession)
  const displayModel = renderModelLabel(mainLoopModel)
  const rawModel =
    mainLoopModelForSession ?? mainLoopModel ?? getModelSetting('model')
  const resolvedModel = rawModel ? parseUserSpecifiedModel(rawModel) : null
  const effortInfo = (() => {
    if (!resolvedModel) return ''
    const resolved = resolveAppliedEffort(resolvedModel, undefined)
    if (resolved === undefined) return ''
    return ` (effort: ${convertEffortValueToLevel(resolved)})`
  })()

  if (mainLoopModelForSession) {
    onDone(
      `Current model: ${chalk.bold(renderModelLabel(mainLoopModelForSession))} (session override)\nBase model: ${displayModel}${effortInfo}`,
    )
  } else {
    onDone(`Current model: ${displayModel}${effortInfo}`)
  }

  return null
}

export const call: LocalJSXCommandCall = async (onDone, _context, args) => {
  args = args?.trim() || ''
  if (COMMON_INFO_ARGS.includes(args)) {
    return <ShowModelAndClose onDone={onDone} />
  }
  if (COMMON_HELP_ARGS.includes(args)) {
    onDone(
      'Run /model to open the model selection menu, or /model [modelName] to set the model.',
      { display: 'system' },
    )
    return
  }

  if (args) {
    return <SetModelAndClose args={args} onDone={onDone} />
  }

  return <ModelPickerWrapper onDone={onDone} />
}

function renderModelLabel(model: string | null): string {
  const raw = model ?? getModelSetting('model')
  return raw ? renderDefaultModelSetting(raw) : 'No model configured'
}
