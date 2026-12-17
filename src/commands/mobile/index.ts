import type { Command } from '../../commands.js'
import * as mobileImpl from './mobile.js'

const mobile = {
  type: 'local-jsx',
  name: 'mobile',
  description: 'Show QR code for the web interface',
  call: (...args) => Reflect.apply(mobileImpl.call, undefined, args),
} satisfies Command

export default mobile
