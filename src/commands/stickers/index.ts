import type { Command } from '../../commands.js'
import * as stickersImpl from './stickers.js'

const stickers = {
  type: 'local',
  name: 'stickers',
  description: 'Order Claude Code stickers',
  supportsNonInteractive: false,
  call: (...args) => Reflect.apply(stickersImpl.call, undefined, args),
} satisfies Command

export default stickers
