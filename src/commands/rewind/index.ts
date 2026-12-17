import type { Command } from '../../commands.js'
import * as rewindImpl from './rewind.js'

const rewind = {
  description: `Restore the code and/or conversation to a previous point`,
  name: 'rewind',
  aliases: ['checkpoint'],
  argumentHint: '',
  type: 'local',
  supportsNonInteractive: false,
  call: (...args) => Reflect.apply(rewindImpl.call, undefined, args),
} satisfies Command

export default rewind
