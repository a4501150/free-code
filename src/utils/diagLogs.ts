type DiagnosticLogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Diagnostic log hook. File output was env-gated and removed; the function is
 * kept as a no-op so call sites stay simple.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function logForDiagnosticsNoPII(
  level: DiagnosticLogLevel,
  event: string,
  data?: Record<string, unknown>,
): void {
  // intentionally empty
}

export async function withDiagnosticsTiming<T>(
  _event: string,
  fn: () => Promise<T>,
  _getData?: (result: T) => Record<string, unknown>,
): Promise<T> {
  return fn()
}
