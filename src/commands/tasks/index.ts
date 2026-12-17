import type { Command } from '../../commands.js'
import * as tasksImpl from './tasks.js'

const tasks = {
  type: 'local-jsx',
  name: 'tasks',
  aliases: ['bashes'],
  description: 'List and manage background tasks',
  call: (...args) => Reflect.apply(tasksImpl.call, undefined, args),
} satisfies Command

export default tasks
