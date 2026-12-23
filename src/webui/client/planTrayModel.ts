/**
 * The input an approval sends back.
 *
 * `plan` is dropped. Leaving it in makes `ExitPlanModeTool` treat the plan as
 * one the user rewrote, and the model is then told "Approved Plan (edited by
 * user)" for a plan nobody touched. The tool reads the plan from disk when the
 * input omits it, which is exactly what the terminal relies on by sending an
 * empty object. This client cannot send an empty one, because the bridge reads
 * that as "use the original input".
 */
export function approvalInput(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const { plan: _plan, ...rest } = input
  return rest
}

export function getPlanText(input: Record<string, unknown>): string {
  return typeof input.plan === 'string' ? input.plan : ''
}
