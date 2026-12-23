import { Agent as HttpsAgent } from 'https'
import memoize from 'lodash-es/memoize.js'
import type * as tls from 'tls'
import * as undici from 'undici'
import { getCACertificates } from './caCerts.js'
import { logForDebugging } from './debug.js'

export type TLSConfig = {
  ca?: string | string[] | Buffer
}

export const getMTLSAgent = memoize((): HttpsAgent | undefined => {
  const caCerts = getCACertificates()

  if (!caCerts) {
    return undefined
  }

  logForDebugging('TLS: Creating HTTPS agent with custom certificates')
  return new HttpsAgent({
    ca: caCerts,
    keepAlive: true,
  })
})

export function getWebSocketTLSOptions(): tls.ConnectionOptions | undefined {
  const caCerts = getCACertificates()
  return caCerts ? { ca: caCerts } : undefined
}

export function getTLSFetchOptions(): {
  tls?: TLSConfig
  dispatcher?: undici.Dispatcher
} {
  const caCerts = getCACertificates()
  if (!caCerts) {
    return {}
  }

  const tlsConfig: TLSConfig = { ca: caCerts }

  if (typeof Bun !== 'undefined') {
    return { tls: tlsConfig }
  }
  logForDebugging('TLS: Created undici agent with custom certificates')
  const agent = new undici.Agent({
    connect: { ca: caCerts },
    pipelining: 1,
  })

  return { dispatcher: agent }
}

export function clearMTLSCache(): void {
  getMTLSAgent.cache.clear?.()
  logForDebugging('Cleared TLS configuration cache')
}
