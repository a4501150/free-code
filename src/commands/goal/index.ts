import type { Command } from '../../commands.js'
import * as goalImpl from './goal.js'

const goal = {
  type: 'local-jsx',
  name: 'goal',
  description: 'Set a goal — keep working until the condition is met',
  argumentHint: '<condition> | clear',
  immediate: true,
  call: (...args) => Reflect.apply(goalImpl.call, undefined, args),
} satisfies Command

export default goal
