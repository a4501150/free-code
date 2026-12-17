import type { Command } from '../../commands.js'
import * as btwImpl from './btw.js'

const btw = {
  type: 'local-jsx',
  name: 'btw',
  description:
    'Ask a quick side question without interrupting the main conversation',
  immediate: true,
  argumentHint: '<question>',
  call: (...args) => Reflect.apply(btwImpl.call, undefined, args),
} satisfies Command

export default btw
