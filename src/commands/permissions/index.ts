import type { Command } from '../../commands.js'
import * as permissionsImpl from './permissions.js'

const permissions = {
  type: 'local-jsx',
  name: 'permissions',
  aliases: ['allowed-tools'],
  description: 'Manage allow & deny tool permission rules',
  call: (...args) => Reflect.apply(permissionsImpl.call, undefined, args),
} satisfies Command

export default permissions
