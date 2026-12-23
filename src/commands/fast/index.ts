import type { Command } from '../../commands.js'
import { isFastModeAvailable } from '../../utils/fastMode.js'
import { shouldInferenceConfigCommandBeImmediate } from '../../utils/immediateCommand.js'

const fast = {
  type: 'local-jsx',
  name: 'fast',
  description: 'Toggle fast mode (supported models only)',
  availability: ['claude-ai', 'console'],
  isEnabled: () => isFastModeAvailable(),
  argumentHint: '[on|off]',
  get immediate() {
    return shouldInferenceConfigCommandBeImmediate()
  },
  call: (...args) =>
    import('./fast.js').then(mod => Reflect.apply(mod.call, undefined, args)),
} satisfies Command

export default fast
