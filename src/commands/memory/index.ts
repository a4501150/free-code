import type { Command } from '../../commands.js'
import * as memoryImpl from './memory.js'

const memory: Command = {
  type: 'local-jsx',
  name: 'memory',
  description: 'Edit Free Code memory files',
  call: (...args) => Reflect.apply(memoryImpl.call, undefined, args),
}

export default memory
