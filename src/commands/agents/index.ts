import type { Command } from '../../commands.js'
import * as agentsImpl from './agents.js'

const agents = {
  type: 'local-jsx',
  name: 'agents',
  description: 'Manage agent configurations',
  call: (...args) => Reflect.apply(agentsImpl.call, undefined, args),
} satisfies Command

export default agents
