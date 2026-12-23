import { isBackgroundTasksEnabled } from '../../utils/backgroundTasks.js'
import {
  getDefaultBashTimeoutMs,
  getMaxBashTimeoutMs,
} from '../../utils/timeouts.js'

export function getDefaultTimeoutMs(): number {
  return getDefaultBashTimeoutMs()
}

export function getMaxTimeoutMs(): number {
  return getMaxBashTimeoutMs()
}

// The patterns below and the `run_in_background` param share one gate: under
// the backgroundTasksEnabled: false setting the param is removed from the
// schema (BashTool.tsx), the Monitor tool is disabled, and the prompt keeps
// only the foreground pattern, so the two never disagree about what exists.

export function getSimplePrompt(): string {
  const patterns: string = isBackgroundTasksEnabled()
    ? [
        'Executes a shell command. Pick the run mode by need:',
        '- Foreground (default): blocks until the command finishes and returns its output. Use this whenever you need the result before your next step — including builds and test suites (raise `timeout` up to 600000ms for slow ones; if a command still outlasts `timeout`, it auto-backgrounds cleanly instead of being killed).',
        '- Background (`run_in_background: true`): returns immediately with a task ID and an output file path; a system task notification reports completion with the exit status. Use this when you have independent work to do in parallel, when launching a server/daemon, or when a command will exceed the foreground timeout.',
        '- To react to output while it is still arriving (tailing a log, waiting for a server ready line, polling a CI job), use the Monitor tool instead.',
      ].join('\n')
    : 'Executes a shell command. The bash tool blocks and returns once the command finishes, with its output.'

  const paragraphs: Array<string> = [
    patterns,
    'Never `sleep` in a Bash command to wait for a result — the background task notification arrives on its own; end your turn and read the output file when it lands.',
    "Every result leads with `[exit N · full output: <path>]`: the command's COMPLETE output stream lives at that path. Inline you see the head and tail of the stream; past the cap the middle is elided with an omission marker — read or grep the path when the inline view is not enough. You never need to redirect output to a file (or keep your own log copy) to preserve it — the header path is always the complete, unfiltered stream, including for background tasks: the completion notification's `<output-file>` is that same full stream, safe to Read or grep repeatedly.",
    "A trailing `| tail`, `| head`, or strict `| grep` (`grep` with `-E` or `-F`, optionally `-i`/`-v`, one pattern) is stripped before execution and applied to your inline result — you get exactly the lines you asked for while the complete stream stays at the header path; the reported exit code is the command's own, and any other grep form runs as written. The window covers the COMBINED output of every command in your line (`a; b | tail -5` includes the output of `a` too) — scope it with a separate Bash call or an explicit group (`(a; b) | tail -5`). Your `>`/`>>` redirects dual-write: the target file receives the bytes and the same stream is still captured; forms a pipeline cannot express (`2>`, inside `$(…)`, mid-pipeline) pass through uncaptured, and the header says so.",
    'In `rg` (ripgrep), `-r` means `--replace`, not recursive: the grep habit `rg -rn PATTERN` overwrites every match with a literal `n` — use `rg -n PATTERN`. rg respects `.gitignore` by default; re-include a path on purpose with `-g <glob>`.',
  ]

  return paragraphs.join('\n\n')
}
