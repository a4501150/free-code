import type { Command } from '../../commands.js'
import * as usageImpl from './usage.js'

export default {
  type: 'local-jsx',
  name: 'usage',
  description: 'Show plan usage limits',
  availability: ['claude-ai'],
  call: (...args) => Reflect.apply(usageImpl.call, undefined, args),
} satisfies Command
