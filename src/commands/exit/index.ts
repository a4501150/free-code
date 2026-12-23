import type { Command } from '../../commands.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import * as exitImpl from './exit.js'

const exit = {
  type: 'local-jsx',
  name: 'exit',
  aliases: ['quit'],
  description: 'Exit the REPL',
  immediate: true,
  call: (onDone: LocalJSXCommandOnDone) => exitImpl.call(onDone),
} satisfies Command

export default exit
