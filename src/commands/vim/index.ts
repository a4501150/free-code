import type { Command } from '../../commands.js'
import * as vimImpl from './vim.js'

const command = {
  name: 'vim',
  description: 'Toggle between Vim and Normal editing modes',
  supportsNonInteractive: false,
  type: 'local',
  call: (...args) => Reflect.apply(vimImpl.call, undefined, args),
} satisfies Command

export default command
