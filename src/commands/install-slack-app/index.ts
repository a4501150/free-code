import type { Command } from '../../commands.js'
import * as installSlackAppImpl from './install-slack-app.js'

const installSlackApp = {
  type: 'local',
  name: 'install-slack-app',
  description: 'Install the Claude Slack app',
  availability: ['claude-ai'],
  supportsNonInteractive: false,
  call: (...args) => Reflect.apply(installSlackAppImpl.call, undefined, args),
} satisfies Command

export default installSlackApp
