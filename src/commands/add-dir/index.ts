import type { Command } from '../../commands.js'
import * as addDirImpl from './add-dir.js'

const addDir = {
  type: 'local-jsx',
  name: 'add-dir',
  description: 'Add a new working directory',
  argumentHint: '<path>',
  call: (...args) => Reflect.apply(addDirImpl.call, undefined, args),
} satisfies Command

export default addDir
