import type { Command } from '../../commands.js'
import * as statsImpl from './stats.js'

const stats = {
  type: 'local-jsx',
  name: 'stats',
  description: 'Show your Claude Code usage statistics and activity',
  call: (...args) => Reflect.apply(statsImpl.call, undefined, args),
} satisfies Command

export default stats
