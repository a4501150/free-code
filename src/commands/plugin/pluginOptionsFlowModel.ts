import type { LoadedPlugin } from '../../types/plugin.js'
import { errorMessage } from '../../utils/errors.js'
import {
  loadMcpServerUserConfig,
  saveMcpServerUserConfig,
} from '../../utils/plugins/mcpbHandler.js'
import {
  getUnconfiguredChannels,
  type UnconfiguredChannel,
} from '../../utils/plugins/mcpPluginIntegration.js'
import { loadAllPlugins } from '../../utils/plugins/pluginLoader.js'
import {
  getUnconfiguredOptions,
  loadPluginOptions,
  type PluginOptionSchema,
  type PluginOptionValues,
  savePluginOptions,
} from '../../utils/plugins/pluginOptionsStorage.js'

/**
 * Post-install lookup: return the LoadedPlugin for the just-installed
 * pluginId so the caller can divert to PluginOptionsFlow. Returns undefined
 * if the plugin somehow didn't make it into the fresh load — callers treat
 * undefined as "carry on closing."
 *
 * Install should have cleared caches already; loadAllPlugins reads fresh.
 */
export async function findPluginOptionsTarget(
  pluginId: string,
): Promise<LoadedPlugin | undefined> {
  const { enabled, disabled } = await loadAllPlugins()
  return [...enabled, ...disabled].find(
    p => p.repository === pluginId || p.source === pluginId,
  )
}

/**
 * A single dialog step in the walk. Top-level options and channels both
 * collapse to this shape — the only difference is which save function runs.
 */
export type PluginConfigStep = {
  key: string
  title: string
  subtitle: string
  schema: PluginOptionSchema
  /** Returns any already-saved values so PluginOptionsDialog can pre-fill and
   *  skip unchanged sensitive fields on reconfigure. */
  load: () => PluginOptionValues | undefined
  save: (values: PluginOptionValues) => void
}

export function buildPluginConfigSteps(
  plugin: LoadedPlugin,
  pluginId: string,
): PluginConfigStep[] {
  const result: PluginConfigStep[] = []

  const unconfigured = getUnconfiguredOptions(plugin)
  if (Object.keys(unconfigured).length > 0) {
    result.push({
      key: 'top-level',
      title: `Configure ${plugin.name}`,
      subtitle: 'Plugin options',
      schema: unconfigured,
      load: () => loadPluginOptions(pluginId),
      save: values =>
        savePluginOptions(pluginId, values, plugin.manifest.userConfig!),
    })
  }

  const channels: UnconfiguredChannel[] = getUnconfiguredChannels(plugin)
  for (const channel of channels) {
    result.push({
      key: `channel:${channel.server}`,
      title: `Configure ${channel.displayName}`,
      subtitle: `Plugin: ${plugin.name}`,
      schema: channel.configSchema,
      load: () =>
        loadMcpServerUserConfig(pluginId, channel.server) ?? undefined,
      save: values =>
        saveMcpServerUserConfig(
          pluginId,
          channel.server,
          values,
          channel.configSchema,
        ),
    })
  }

  return result
}

export function savePluginConfigStep(
  step: PluginConfigStep,
  values: PluginOptionValues,
): { ok: true } | { ok: false; message: string } {
  try {
    step.save(values)
    return { ok: true }
  } catch (err) {
    return { ok: false, message: errorMessage(err) }
  }
}
