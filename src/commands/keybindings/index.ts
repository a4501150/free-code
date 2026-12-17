import type { Command } from '../../commands.js'
import * as keybindingsImpl from './keybindings.js'

const keybindings = {
  name: 'keybindings',
  description: 'Open or create your keybindings configuration file',
  supportsNonInteractive: false,
  type: 'local',
  call: (...args) => Reflect.apply(keybindingsImpl.call, undefined, args),
} satisfies Command

export default keybindings
