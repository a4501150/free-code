import * as React from 'react'
import { useContext } from 'react'

/**
 * Indicates shell output should be shown in full (not truncated), used to
 * auto-expand the most recent user `!` command output.
 */
const ExpandShellOutputContext = React.createContext(false)

export function ExpandShellOutputProvider({
  children,
}: {
  children: React.ReactNode
}): React.ReactNode {
  return (
    <ExpandShellOutputContext.Provider value={true}>
      {children}
    </ExpandShellOutputContext.Provider>
  )
}

export function useExpandShellOutput(): boolean {
  return useContext(ExpandShellOutputContext)
}
