import type { Command } from '../../commands.js'
import { isClaudeAISubscriber } from '../../utils/auth.js'
import * as rateLimitOptionsImpl from './rate-limit-options.js'

const rateLimitOptions = {
  type: 'local-jsx',
  name: 'rate-limit-options',
  description: 'Show options when rate limit is reached',
  isEnabled: () => {
    if (!isClaudeAISubscriber()) {
      return false
    }

    return true
  },
  isHidden: true,
  call: (...args) => Reflect.apply(rateLimitOptionsImpl.call, undefined, args),
} satisfies Command

export default rateLimitOptions
