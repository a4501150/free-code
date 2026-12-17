import type { Command } from '../../commands.js'
import * as releaseNotesImpl from './release-notes.js'

const releaseNotes: Command = {
  description: 'View release notes',
  name: 'release-notes',
  type: 'local',
  supportsNonInteractive: true,
  call: (...args) => Reflect.apply(releaseNotesImpl.call, undefined, args),
}

export default releaseNotes
