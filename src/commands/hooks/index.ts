import type { Command } from '../../commands.js'
import * as hooksImpl from './hooks.js'

const hooks = {
  type: 'local-jsx',
  name: 'hooks',
  description: 'View hook configurations for tool events',
  immediate: true,
  call: (...args) => Reflect.apply(hooksImpl.call, undefined, args),
} satisfies Command

export default hooks
