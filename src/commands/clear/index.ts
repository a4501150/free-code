import type { Command } from '../../commands.js'
import * as clearImpl from './clear.js'

const clear = {
  type: 'local',
  name: 'clear',
  description: 'Clear conversation history and free up context',
  aliases: ['reset', 'new'],
  // Headless/web GUI: the attach protocol handles the session switch a
  // /clear causes (hostSingleton's onSessionSwitch → session_changed), and
  // clearConversation only needs the headless command context, so it is
  // safe to expose where a fresh session isn't an option.
  supportsNonInteractive: true,
  call: (...args) => Reflect.apply(clearImpl.call, undefined, args),
} satisfies Command

export default clear
