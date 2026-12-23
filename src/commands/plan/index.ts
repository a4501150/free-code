import type { Command } from '../../commands.js'
import * as planImpl from './plan.js'

const plan = {
  type: 'local-jsx',
  name: 'plan',
  description: 'Enable plan mode or view the current session plan',
  argumentHint: '[open|<description>]',
  call: (...args) => Reflect.apply(planImpl.call, undefined, args),
} satisfies Command

export default plan
