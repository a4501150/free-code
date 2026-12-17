import type { Command } from '../../commands.js'
import * as branchImpl from './branch.js'

const branch = {
  type: 'local-jsx',
  name: 'branch',
  aliases: ['fork'],
  description: 'Create a branch of the current conversation at this point',
  argumentHint: '[name]',
  call: (...args) => Reflect.apply(branchImpl.call, undefined, args),
} satisfies Command

export default branch
