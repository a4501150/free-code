import { useEffect, useState } from 'react'
import { checkAuthSession } from '../clientActions.js'

/**
 * Owns the authentication gate state: asks `/api/me` once on mount and exposes
 * the session csrf token (null while unauthenticated or still checking).
 */
export function useAuthGate(): {
  csrf: string | null
  checked: boolean
  onAuthenticated(csrf: string): void
} {
  const [csrf, setCsrf] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    void checkAuthSession().then(me => {
      if (me) setCsrf(me.csrf)
      setChecked(true)
    })
  }, [])

  return { csrf, checked, onAuthenticated: setCsrf }
}
