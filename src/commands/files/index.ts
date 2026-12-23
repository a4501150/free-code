import type { Command } from '../../commands.js'
import * as filesImpl from './files.js'

const files = {
  type: 'local',
  name: 'files',
  description: 'List all files currently in context',
  isEnabled: () => true,
  supportsNonInteractive: true,
  call: (...args) => Reflect.apply(filesImpl.call, undefined, args),
} satisfies Command

export default files
