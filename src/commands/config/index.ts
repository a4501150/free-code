import type { Command } from '../../commands.js'
import * as configImpl from './config.js'

const config = {
  type: 'local-jsx',
  name: 'config',
  description: 'Open config panel',
  call: (...args) => Reflect.apply(configImpl.call, undefined, args),
} satisfies Command

export default config
