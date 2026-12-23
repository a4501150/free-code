/** Session-lifecycle rpc bodies, shared by whatever hosts the buttons. */
export function rpcBody(method: 'compact' | 'clear'): unknown {
  return { kind: 'rpc', method }
}
