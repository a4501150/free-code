import { login, logout, whoAmI, type LoginResult } from './api.js'

export type LoginOutcome =
  | { ok: true; csrf: string }
  | { ok: false; error: string }

export function getLoginErrorMessage(result: LoginResult): string {
  return result === 'throttled'
    ? 'Too many attempts. Wait, then try again.'
    : 'Wrong password.'
}

export async function checkAuthSession(): Promise<{ csrf: string } | null> {
  return whoAmI()
}

export async function submitLogin(password: string): Promise<LoginOutcome> {
  const result = await login(password)
  if (result === 'ok') {
    const me = await whoAmI()
    if (me) {
      return { ok: true, csrf: me.csrf }
    }
  }
  return { ok: false, error: getLoginErrorMessage(result) }
}

export async function logoutAndReload(csrf: string): Promise<void> {
  await logout(csrf)
  window.location.reload()
}
