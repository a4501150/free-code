import type { Command } from '../../commands.js'
import * as resumeImpl from './resume.js'

const resume: Command = {
  type: 'local-jsx',
  name: 'resume',
  description: 'Resume a previous conversation',
  aliases: ['continue'],
  argumentHint: '[conversation id or search term]',
  call: (...args) => Reflect.apply(resumeImpl.call, undefined, args),
}

export default resume
