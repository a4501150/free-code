import type { Command } from '../../commands.js'
import * as helpImpl from './help.js'

const help = {
  type: 'local-jsx',
  name: 'help',
  description: 'Show help and available commands',
  call: (...args) => Reflect.apply(helpImpl.call, undefined, args),
} satisfies Command

export default help
