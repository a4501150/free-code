import type { Command } from '../../commands.js'
import * as heapdumpImpl from './heapdump.js'

const heapDump = {
  type: 'local',
  name: 'heapdump',
  description: 'Dump the JS heap to ~/Desktop',
  isHidden: true,
  supportsNonInteractive: true,
  call: (...args) => Reflect.apply(heapdumpImpl.call, undefined, args),
} satisfies Command

export default heapDump
