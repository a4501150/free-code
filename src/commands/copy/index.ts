import type { Command } from '../../commands.js'
import * as copyImpl from './copy.js'

const copy = {
  type: 'local-jsx',
  name: 'copy',
  description:
    "Copy Free Code's last response to clipboard (or /copy N for the Nth-latest)",
  call: (...args) => Reflect.apply(copyImpl.call, undefined, args),
} satisfies Command

export default copy
