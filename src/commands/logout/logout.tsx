import * as React from 'react'
import { Text } from '../../ink.js'
import { performLogout, scheduleLogoutShutdown } from './logoutModel.js'

export {
  clearAuthRelatedCaches,
  performLogout,
  scheduleLogoutShutdown,
} from './logoutModel.js'

export async function call(): Promise<React.ReactNode> {
  await performLogout({ clearOnboarding: true })

  const message = <Text>Successfully logged out.</Text>

  scheduleLogoutShutdown()

  return message
}
