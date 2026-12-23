import type { Command } from '../../commands.js'
import * as diffImpl from './diff.js'

export default {
  type: 'local-jsx',
  name: 'diff',
  description: 'View uncommitted changes and per-turn diffs',
  call: (...args) => Reflect.apply(diffImpl.call, undefined, args),
} satisfies Command
