import { getIsNonInteractiveSession } from '../../bootstrap/state.js'
import type { Command } from '../../commands.js'
import { isOverageProvisioningAllowed } from '../../utils/auth.js'
import * as extraUsageImpl from './extra-usage.js'
import * as extraUsageNoninteractiveImpl from './extra-usage-noninteractive.js'

export const extraUsage = {
  type: 'local-jsx',
  name: 'extra-usage',
  description: 'Configure extra usage to keep working when limits are hit',
  isEnabled: () =>
    isOverageProvisioningAllowed() && !getIsNonInteractiveSession(),
  call: (...args) => Reflect.apply(extraUsageImpl.call, undefined, args),
} satisfies Command

export const extraUsageNonInteractive = {
  type: 'local',
  name: 'extra-usage',
  supportsNonInteractive: true,
  description: 'Configure extra usage to keep working when limits are hit',
  isEnabled: () =>
    isOverageProvisioningAllowed() && getIsNonInteractiveSession(),
  get isHidden() {
    return !getIsNonInteractiveSession()
  },
  call: (...args) =>
    Reflect.apply(extraUsageNoninteractiveImpl.call, undefined, args),
} satisfies Command
