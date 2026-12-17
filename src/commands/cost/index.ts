import type { Command } from '../../commands.js'
import * as costImpl from './cost.js'

const cost = {
  type: 'local-jsx',
  name: 'cost',
  description: 'Show session cost and usage',
  call: (...args) => Reflect.apply(costImpl.call, undefined, args),
} satisfies Command

export default cost
