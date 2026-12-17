import type { Command } from '../../commands.js'
import * as buddyImpl from './buddy.js'

const buddy = {
  type: 'local-jsx',
  name: 'buddy',
  description: 'Manage your companion',
  isEnabled: () => true,
  argumentHint: '[info|pet|mute|unmute]',
  call: (...args) => Reflect.apply(buddyImpl.call, undefined, args),
} satisfies Command

export default buddy
