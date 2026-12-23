import type { Command } from '../../commands.js'
import * as ideImpl from './ide.js'

const ide = {
  type: 'local-jsx',
  name: 'ide',
  description: 'Manage IDE integrations and show status',
  argumentHint: '[open]',
  call: (...args) => Reflect.apply(ideImpl.call, undefined, args),
} satisfies Command

export default ide
