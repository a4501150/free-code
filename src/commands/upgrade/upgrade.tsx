import * as React from 'react'
import type { LocalJSXCommandContext } from '../../commands.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import { logError } from '../../utils/log.js'
import { Login } from '../login/login.js'
import { isAlreadyOnHighestMaxPlan, openUpgradePage } from './upgradeModel.js'

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: LocalJSXCommandContext,
): Promise<React.ReactNode | null> {
  try {
    if (await isAlreadyOnHighestMaxPlan()) {
      setTimeout(
        onDone,
        0,
        'You are already on the highest Max subscription plan. For additional usage, run /login to switch to an API usage-billed account.',
      )
      return null
    }

    await openUpgradePage()

    return (
      <Login
        startingMessage={
          'Starting new login following /upgrade. Exit with Ctrl-C to use existing account.'
        }
        onDone={success => {
          context.onChangeAPIKey()
          onDone(success ? 'Login successful' : 'Login interrupted')
        }}
      />
    )
  } catch (error) {
    logError(error as Error)
    setTimeout(
      onDone,
      0,
      'Failed to open browser. Please visit https://claude.ai/upgrade/max to upgrade.',
    )
  }
  return null
}
