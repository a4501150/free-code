import type { Command } from '../../commands.js'
import * as statusImpl from './status.js'

const status = {
  type: 'local-jsx',
  name: 'status',
  description:
    'Show Claude Code status including version, model, account, API connectivity, and tool statuses',
  immediate: true,
  call: (...args) => Reflect.apply(statusImpl.call, undefined, args),
} satisfies Command

export default status
