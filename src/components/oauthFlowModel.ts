import { startAntigravityLogin } from '../services/oauth/logins/antigravity.js'
import { startCodexLogin } from '../services/oauth/logins/codex.js'
import { errorMessage } from '../utils/errors.js'

export type OAuthFlowStatus =
  | { state: 'starting' }
  | { state: 'waiting'; url: string }
  | { state: 'success' }
  | { state: 'error'; message: string }

export async function performAntigravityOAuth(
  onUrl: (url: string) => Promise<void>,
  waitForManualCode: () => Promise<string>,
): Promise<OAuthFlowStatus> {
  try {
    await startAntigravityLogin(onUrl, waitForManualCode)
    return { state: 'success' }
  } catch (err) {
    return { state: 'error', message: errorMessage(err) }
  }
}

export async function performCodexOAuth(
  onUrl: (url: string) => Promise<void>,
  waitForManualCode: () => Promise<string>,
): Promise<OAuthFlowStatus> {
  try {
    await startCodexLogin(onUrl, waitForManualCode)
    return { state: 'success' }
  } catch (err) {
    return { state: 'error', message: errorMessage(err) }
  }
}
