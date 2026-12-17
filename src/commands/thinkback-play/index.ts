import type { Command } from '../../commands.js'
import * as thinkbackPlayImpl from './thinkback-play.js'

// Called by the thinkback skill after generation is complete
const thinkbackPlay = {
  type: 'local',
  name: 'thinkback-play',
  description: 'Play the thinkback animation',
  isEnabled: () => true,
  isHidden: true,
  supportsNonInteractive: false,
  call: (...args) => Reflect.apply(thinkbackPlayImpl.call, undefined, args),
} satisfies Command

export default thinkbackPlay
