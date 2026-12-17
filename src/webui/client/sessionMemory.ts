/**
 * The session the browser was last looking at, kept across a refresh so the
 * page lands back where the user left it. Only the session id is remembered:
 * a process key goes stale the moment that process ends, while the follow
 * machinery can find whoever serves the session now.
 */
const ACTIVE_SESSION_KEY = 'webui.activeSessionId'

export function readActiveSessionId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_SESSION_KEY)
  } catch {
    return null
  }
}

export function writeActiveSessionId(sessionId: string | null): void {
  try {
    if (sessionId) localStorage.setItem(ACTIVE_SESSION_KEY, sessionId)
    else localStorage.removeItem(ACTIVE_SESSION_KEY)
  } catch {
    // A browser with storage disabled simply loses the memory.
  }
}
