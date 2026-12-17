import type { Command } from '../../commands.js'
import * as pluginImpl from './plugin.js'

const plugin = {
  type: 'local-jsx',
  name: 'plugin',
  aliases: ['plugins', 'marketplace'],
  description: 'Manage Claude Code plugins',
  immediate: true,
  call: (...args) => Reflect.apply(pluginImpl.call, undefined, args),
} satisfies Command

export default plugin
