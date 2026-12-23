/**
 * Post-install/post-enable config prompt.
 *
 * Given a LoadedPlugin, checks both the top-level manifest.userConfig and the
 * channel-specific userConfig. Walks PluginOptionsDialog through each
 * unconfigured item, saving via the appropriate storage function. Calls
 * onDone('skipped') immediately if nothing needs filling.
 */

import * as React from 'react'
import type { LoadedPlugin } from '../../types/plugin.js'
import type { PluginOptionValues } from '../../utils/plugins/pluginOptionsStorage.js'
import { PluginOptionsDialog } from './PluginOptionsDialog.js'
import {
  buildPluginConfigSteps,
  savePluginConfigStep,
  type PluginConfigStep,
} from './pluginOptionsFlowModel.js'

export { findPluginOptionsTarget } from './pluginOptionsFlowModel.js'

type Props = {
  plugin: LoadedPlugin
  /** `name@marketplace` — the savePluginOptions / saveMcpServerUserConfig key. */
  pluginId: string
  /**
   * `configured` = user filled all fields. `skipped` = nothing needed
   * configuring, or user hit cancel. `error` = save threw.
   */
  onDone: (outcome: 'configured' | 'skipped' | 'error', detail?: string) => void
}

export function PluginOptionsFlow({
  plugin,
  pluginId,
  onDone,
}: Props): React.ReactNode {
  // Build the step list once at mount. Re-calling after a save would drop the
  // item we just configured.
  const [steps] = React.useState<PluginConfigStep[]>(() =>
    buildPluginConfigSteps(plugin, pluginId),
  )

  const [index, setIndex] = React.useState(0)

  // Latest-ref: lets the effect close over the current onDone without
  // re-running when the parent re-renders.
  const onDoneRef = React.useRef(onDone)
  onDoneRef.current = onDone

  // Nothing to configure → tell the caller and render nothing. Effect,
  // not inline call: calling setState in the parent during our render
  // is a React rules-of-hooks violation.
  React.useEffect(() => {
    if (steps.length === 0) {
      onDoneRef.current('skipped')
    }
  }, [steps.length])

  if (steps.length === 0) {
    return null
  }

  const current = steps[index]!

  function handleSave(values: PluginOptionValues): void {
    const result = savePluginConfigStep(current, values)
    if (!result.ok) {
      onDone('error', result.message)
      return
    }
    const next = index + 1
    if (next < steps.length) {
      setIndex(next)
    } else {
      onDone('configured')
    }
  }

  // key forces a remount when advancing to the next step — React would
  // otherwise reuse the instance and carry PluginOptionsDialog's
  // internal useState (field index, typed values) over.
  return (
    <PluginOptionsDialog
      key={current.key}
      title={current.title}
      subtitle={current.subtitle}
      configSchema={current.schema}
      initialValues={current.load()}
      onSave={handleSave}
      onCancel={() => onDone('skipped')}
    />
  )
}
