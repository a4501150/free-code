import * as React from 'react'
import { Text } from '../../ink.js'
import { gracefulShutdownSync } from '../../utils/gracefulShutdown.js'
import { performLogout } from './logoutModel.js'

export { clearAuthRelatedCaches, performLogout } from './logoutModel.js'

export function scheduleLogoutShutdown(): void {
  setTimeout(() => {
    gracefulShutdownSync(0, 'logout')
  }, 200)
}

export async function call(): Promise<React.ReactNode> {
  await performLogout({ clearOnboarding: true })

  const message = <Text>Successfully logged out.</Text>

  scheduleLogoutShutdown()

  return message
}
