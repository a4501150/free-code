import { Login } from './components/Login.js'
import { Shell } from './components/Shell.js'
import { useAuthGate } from './hooks/useAuthGate.js'

/** The authentication gate. Everything else lives below `Shell`. */
export function App(): React.ReactElement {
  const { csrf, checked, onAuthenticated } = useAuthGate()

  if (!checked) return <main className="boot">…</main>
  if (!csrf) return <Login onAuthenticated={onAuthenticated} />
  return <Shell csrf={csrf} />
}
