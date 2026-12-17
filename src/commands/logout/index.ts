import type { Command } from '../../commands.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import * as logoutImpl from './logout.js'

export default {
  type: 'local-jsx',
  name: 'logout',
  description: 'Sign out from your account',
  isEnabled: () => !isEnvTruthy(process.env.DISABLE_LOGOUT_COMMAND),
  call: (...args) => Reflect.apply(logoutImpl.call, undefined, args),
} satisfies Command
