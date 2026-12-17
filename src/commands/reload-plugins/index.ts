/**
 * /reload-plugins — Layer-3 refresh. Applies pending plugin changes to the
 * running session.
 */
import type { Command } from '../../commands.js'
import * as reloadPluginsImpl from './reload-plugins.js'

const reloadPlugins = {
  type: 'local',
  name: 'reload-plugins',
  description: 'Activate pending plugin changes in the current session',
  // SDK callers use query.reloadPlugins() (control request) instead of
  // sending this as a text prompt — that returns structured data
  // (commands, agents, plugins, mcpServers) for UI updates.
  supportsNonInteractive: false,
  call: (...args) => Reflect.apply(reloadPluginsImpl.call, undefined, args),
} satisfies Command

export default reloadPlugins
