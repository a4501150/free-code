import type { Command } from '../../commands.js'
import * as thinkbackImpl from './thinkback.js'

const thinkback = {
  type: 'local-jsx',
  name: 'think-back',
  description: 'Your 2025 Claude Code Year in Review',
  isEnabled: () => true,
  call: (...args) => Reflect.apply(thinkbackImpl.call, undefined, args),
} satisfies Command

export default thinkback
