import type { Command } from '../../commands.js'
import * as logoutImpl from './logout.js'

export default {
  type: 'local-jsx',
  name: 'logout',
  description: 'Sign out from your account',
  call: (...args) => Reflect.apply(logoutImpl.call, undefined, args),
} satisfies Command
