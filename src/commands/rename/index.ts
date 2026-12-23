import type { Command } from '../../commands.js'
import * as renameImpl from './rename.js'

const rename = {
  type: 'local-jsx',
  name: 'rename',
  description: 'Rename the current conversation',
  immediate: true,
  argumentHint: '[name]',
  call: (...args) => Reflect.apply(renameImpl.call, undefined, args),
} satisfies Command

export default rename
