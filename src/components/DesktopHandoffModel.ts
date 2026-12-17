import { openBrowser } from '../utils/browser.js'
import {
  getDesktopInstallStatus,
  openCurrentSessionInDesktop,
} from '../utils/desktopDeepLink.js'
import { gracefulShutdown } from '../utils/gracefulShutdown.js'
import { flushSessionStorage } from '../utils/sessionStorage.js'

export const DESKTOP_DOCS_URL = 'https://clau.de/desktop'

export function getDownloadUrl(): string {
  switch (process.platform) {
    case 'win32':
      return 'https://claude.ai/api/desktop/win32/x64/exe/latest/redirect'
    default:
      return 'https://claude.ai/api/desktop/darwin/universal/dmg/latest/redirect'
  }
}

export type DesktopInstallCheck =
  | { kind: 'prompt-download'; message: string }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

export async function checkDesktopInstall(): Promise<DesktopInstallCheck> {
  const installStatus = await getDesktopInstallStatus()

  if (installStatus.status === 'not-installed') {
    return {
      kind: 'prompt-download',
      message: 'Claude Desktop is not installed.',
    }
  }

  if (installStatus.status === 'version-too-old') {
    return {
      kind: 'prompt-download',
      message: `Claude Desktop needs to be updated (found v${installStatus.version}, need v1.1.2396+).`,
    }
  }

  return { kind: 'ready' }
}

export function openDesktopDownloadPage(): void {
  openBrowser(getDownloadUrl()).catch(() => {})
}

export async function flushSessionForDesktop(): Promise<void> {
  await flushSessionStorage()
}

export async function openCurrentDesktopSession(): Promise<{
  success: boolean
  error?: string
}> {
  return openCurrentSessionInDesktop()
}

export async function shutdownAfterDesktopHandoff(): Promise<void> {
  await gracefulShutdown(0, 'other')
}
