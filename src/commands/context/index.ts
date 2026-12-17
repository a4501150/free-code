import { getIsNonInteractiveSession } from '../../bootstrap/state.js'
import type { Command } from '../../commands.js'
import * as contextImpl from './context.js'
import * as contextNoninteractiveImpl from './context-noninteractive.js'

export const context: Command = {
  name: 'context',
  description: 'Visualize current context usage as a colored grid',
  isEnabled: () => !getIsNonInteractiveSession(),
  type: 'local-jsx',
  call: (...args) => Reflect.apply(contextImpl.call, undefined, args),
}

export const contextNonInteractive: Command = {
  type: 'local',
  name: 'context',
  supportsNonInteractive: true,
  description: 'Show current context usage',
  get isHidden() {
    return !getIsNonInteractiveSession()
  },
  isEnabled() {
    return getIsNonInteractiveSession()
  },
  call: (...args) =>
    Reflect.apply(contextNoninteractiveImpl.call, undefined, args),
}
