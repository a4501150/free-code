import { toString as qrToString } from 'qrcode'
import { sendDaemonControl } from '../../webui/daemonControl.js'
import { readAuthFile } from '../../webui/gateway/auth.js'

export type MobileSessionOutcome =
  | { status: 'ready'; url: string; qrCode: string }
  | { status: 'error'; message: string }

async function buildQrCode(url: string): Promise<string> {
  return qrToString(url.toUpperCase(), {
    type: 'utf8',
    errorCorrectionLevel: 'L',
    margin: 4,
  })
}

export async function resolveMobileSession(
  onProgress: (status: 'checking' | 'starting') => void,
): Promise<MobileSessionOutcome> {
  try {
    onProgress('checking')
    const probe = await sendDaemonControl({ kind: 'web.status' }, 2000)
    if (probe?.ok && probe.status.running) {
      const webUrl = probe.status.publicUrl ?? probe.status.url
      if (webUrl) {
        return {
          status: 'ready',
          url: webUrl,
          qrCode: await buildQrCode(webUrl),
        }
      }
    }

    if (!readAuthFile()) {
      return {
        status: 'error',
        message: 'No password is set. Run `claude web start` first to set one.',
      }
    }

    onProgress('starting')

    const { daemonMain } = await import('../../daemon/main.js')
    const daemonProbe = await sendDaemonControl({ kind: 'web.status' }, 2000)
    if (!daemonProbe) {
      await daemonMain(['start'])
      for (let attempt = 0; attempt < 50; attempt++) {
        await Bun.sleep(100)
        if (await sendDaemonControl({ kind: 'web.status' }, 2000)) break
      }
    }

    const startResult = await sendDaemonControl({
      kind: 'web.start',
      options: { tunnel: 'cloudflared' },
    })
    if (!startResult?.ok) {
      return {
        status: 'error',
        message: startResult
          ? `Start failed: ${startResult.error}`
          : 'The daemon did not respond.',
      }
    }

    const webUrl = startResult.status.publicUrl ?? startResult.status.url
    if (!webUrl) {
      return {
        status: 'error',
        message: 'The web server started but returned no URL.',
      }
    }

    return {
      status: 'ready',
      url: webUrl,
      qrCode: await buildQrCode(webUrl),
    }
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}
