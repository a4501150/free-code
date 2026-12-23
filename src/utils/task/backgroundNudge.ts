/**
 * The one nudge a just-backgrounded command carries. Single source: the
 * tool_result text the model receives and the TUI result line render the
 * same sentence verbatim — the user sees exactly what the model was told.
 */
export const BACKGROUND_TASK_NUDGE =
  'The command keeps running until it exits. Do not poll it or run `sleep` to wait — a system task notification reporting its status and output file will arrive in a later turn. If you have nothing else to do, end your turn with no tool calls. The output file holds the COMPLETE unfiltered stream and stays readable after completion, so you never need your own log copy.'

export const SUBAGENT_BACKGROUND_TASK_NUDGE =
  'The command keeps running until it exits. Do not poll it (with BackgroundTaskList, Read, tail, or `sleep`) — a system task notification reporting its status and output file will wake you automatically. If you have nothing else to do, end your turn with no tool calls: while you own running background tasks, that parks your run without ending it. The output file holds the COMPLETE unfiltered stream and stays readable after completion.'

export function getBackgroundTaskNudge(isSubagent: boolean): string {
  return isSubagent ? SUBAGENT_BACKGROUND_TASK_NUDGE : BACKGROUND_TASK_NUDGE
}
