import type { DomainToolResultBlockParam } from '../../types/domain.js'
import { BashPermissionRequest } from '../../components/permissions/BashPermissionRequest/BashPermissionRequest.js'
import {
  copyFile,
  stat as fsStat,
  truncate as fsTruncate,
  link,
} from 'fs/promises'
import * as React from 'react'
import type { AppState } from 'src/state/AppStateStore.js'
import { z } from 'zod/v4'
import { getAssistantActive } from '../../bootstrap/state.js'
import { TOOL_SUMMARY_MAX_LENGTH } from '../../constants/toolLimits.js'
import { notifyVscodeFileUpdated } from '../../services/mcp/vscodeSdkMcp.js'
import type {
  CanUseToolFn,
  SetToolJSXFn,
  ToolCallProgress,
  ToolUseContext,
} from '../../Tool.js'
import { buildTool, type ToolDef } from '../../Tool.js'
import {
  backgroundExistingForegroundTask,
  markTaskNotified,
  registerForeground,
  spawnShellTask,
  unregisterForeground,
} from '../../tasks/LocalShellTask/LocalShellTask.js'
import type { AgentId } from '../../types/ids.js'
import type { AssistantMessage } from '../../types/message.js'
import { parseForSecurity } from '../../utils/bash/ast.js'
import { splitCommandWithOperators } from '../../utils/bash/commands.js'
import { getCwd } from '../../utils/cwd.js'
import { isBackgroundTasksEnabled } from '../../utils/backgroundTasks.js'
import { isENOENT, ShellError } from '../../utils/errors.js'
import {
  detectFileEncoding,
  detectLineEndings,
  getFileModificationTime,
  writeTextContent,
} from '../../utils/file.js'
import {
  fileHistoryEnabled,
  fileHistoryTrackEdit,
} from '../../utils/fileHistory.js'
import { recordBashReadSighting } from '../../utils/fileSightings.js'
import { formatDuration, truncate } from '../../utils/format.js'
import { getFsImplementation, readFileRange } from '../../utils/fsOperations.js'
import { expandPath } from '../../utils/path.js'
import type { PermissionResult } from '../../utils/permissions/PermissionResult.js'
import {
  rewriteRedirectsForDualWrite,
  stripTrailingOutputLimiters,
} from '../../utils/bash/outputCapture.js'
import { getMaxOutputLength } from '../../utils/shell/outputLimits.js'
import { exec } from '../../utils/Shell.js'
import type { ExecResult } from '../../utils/ShellCommand.js'
import { getPlatform } from '../../utils/platform.js'
import { windowsPathToPosixPath } from '../../utils/windowsPaths.js'
import { semanticBoolean } from '../../utils/semanticBoolean.js'
import { semanticNumber } from '../../utils/semanticNumber.js'
import { EndTruncatingAccumulator } from '../../utils/stringUtils.js'
import { BACKGROUND_TASK_NUDGE } from '../../utils/task/backgroundNudge.js'
import {
  decideWaitNudge,
  scanPriorWaitNudges,
  WAIT_NUDGE_KINDS,
} from '../../utils/task/waitNudge.js'
import { getRunningOwnedShellTasks } from '../../tasks/ownership.js'
import { detectBlockingWait } from '../../utils/bash/sleepWait.js'
import { getTaskOutputPath } from '../../utils/task/diskOutput.js'
import { TaskOutput } from '../../utils/task/TaskOutput.js'
import { isOutputLineTruncated } from '../../utils/terminal.js'
import {
  buildLargeToolResultMessage,
  ensureToolResultsDir,
  generatePreview,
  getToolResultPath,
  PREVIEW_SIZE_BYTES,
} from '../../utils/toolResultStorage.js'
import { userFacingName as fileEditUserFacingName } from '../FileEditTool/UI.js'
import { trackGitOperations } from '../shared/gitOperationTracking.js'
import {
  bashToolHasPermission,
  isNormalizedCdCommand,
  matchWildcardPattern,
  permissionRuleExtractPrefix,
} from './bashPermissions.js'
import { interpretCommandResult } from './commandSemantics.js'
import {
  getDefaultTimeoutMs,
  getMaxTimeoutMs,
  getSimplePrompt,
} from './prompt.js'
import { checkReadOnlyConstraints } from './readOnlyValidation.js'
import { parseSedEditCommand } from './sedEditParser.js'
import { BASH_TOOL_NAME } from './toolName.js'
import {
  backgroundHintToolJSX,
  PROGRESS_THRESHOLD_MS,
  renderToolResultMessage,
  renderToolUseErrorMessage,
  renderToolUseMessage,
  renderToolUseProgressMessage,
} from './UI.js'
import {
  buildImageToolResult,
  isImageOutput,
  resetCwdIfOutsideProject,
  resizeShellImageOutput,
  stdErrAppendShellResetMessage,
  stripEmptyLines,
} from './utils.js'

const EOL = '\n'

// In assistant mode, blocking bash auto-backgrounds after this many ms in the main agent
const ASSISTANT_BLOCKING_BUDGET_MS = 15_000

// Search commands for collapsible display (grep, find, etc.)
const BASH_SEARCH_COMMANDS = new Set([
  'find',
  'grep',
  'rg',
  'ag',
  'ack',
  'locate',
  'which',
  'whereis',
])

// Read/view commands for collapsible display (cat, head, etc.)
const BASH_READ_COMMANDS = new Set([
  'cat',
  'head',
  'tail',
  'less',
  'more',
  // Analysis commands
  'wc',
  'stat',
  'file',
  'strings',
  // Data processing — commonly used to parse/transform file content in pipes
  'jq',
  'awk',
  'cut',
  'sort',
  'uniq',
  'tr',
])

// Directory-listing commands for collapsible display (ls, tree, du).
// Split from BASH_READ_COMMANDS so the summary says "Listed N directories"
// instead of the misleading "Read N files".
const BASH_LIST_COMMANDS = new Set(['ls', 'tree', 'du'])

// Commands that are semantic-neutral in any position — pure output/status commands
// that don't change the read/search nature of the overall pipeline.
// e.g. `ls dir && echo "---" && ls dir2` is still a read-only compound command.
const BASH_SEMANTIC_NEUTRAL_COMMANDS = new Set([
  'echo',
  'printf',
  'true',
  'false',
  ':', // bash no-op
])

// Commands that typically produce no stdout on success
const BASH_SILENT_COMMANDS = new Set([
  'mv',
  'cp',
  'rm',
  'mkdir',
  'rmdir',
  'chmod',
  'chown',
  'chgrp',
  'touch',
  'ln',
  'cd',
  'export',
  'unset',
  'wait',
])

/**
 * Checks if a bash command is a search or read operation.
 * Used to determine if the command should be collapsed in the UI.
 * Returns an object indicating whether it's a search or read operation.
 *
 * For pipelines (e.g., `cat file | bq`), ALL parts must be search/read commands
 * for the whole command to be considered collapsible.
 *
 * Semantic-neutral commands (echo, printf, true, false, :) are skipped in any
 * position, as they're pure output/status commands that don't affect the read/search
 * nature of the pipeline (e.g. `ls dir && echo "---" && ls dir2` is still a read).
 */
export function isSearchOrReadBashCommand(command: string): {
  isSearch: boolean
  isRead: boolean
  isList: boolean
} {
  let partsWithOperators: string[]
  try {
    partsWithOperators = splitCommandWithOperators(command)
  } catch {
    // If we can't parse the command due to malformed syntax,
    // it's not a search/read command
    return { isSearch: false, isRead: false, isList: false }
  }

  if (partsWithOperators.length === 0) {
    return { isSearch: false, isRead: false, isList: false }
  }

  let hasSearch = false
  let hasRead = false
  let hasList = false
  let hasNonNeutralCommand = false
  let skipNextAsRedirectTarget = false

  for (const part of partsWithOperators) {
    if (skipNextAsRedirectTarget) {
      skipNextAsRedirectTarget = false
      continue
    }

    if (part === '>' || part === '>>' || part === '>&') {
      skipNextAsRedirectTarget = true
      continue
    }

    if (part === '||' || part === '&&' || part === '|' || part === ';') {
      continue
    }

    const baseCommand = part.trim().split(/\s+/)[0]
    if (!baseCommand) {
      continue
    }

    if (BASH_SEMANTIC_NEUTRAL_COMMANDS.has(baseCommand)) {
      continue
    }

    hasNonNeutralCommand = true

    const isPartSearch = BASH_SEARCH_COMMANDS.has(baseCommand)
    const isPartRead = BASH_READ_COMMANDS.has(baseCommand)
    const isPartList = BASH_LIST_COMMANDS.has(baseCommand)

    if (!isPartSearch && !isPartRead && !isPartList) {
      return { isSearch: false, isRead: false, isList: false }
    }

    if (isPartSearch) hasSearch = true
    if (isPartRead) hasRead = true
    if (isPartList) hasList = true
  }

  // Only neutral commands (e.g., just "echo foo") -- not collapsible
  if (!hasNonNeutralCommand) {
    return { isSearch: false, isRead: false, isList: false }
  }

  return { isSearch: hasSearch, isRead: hasRead, isList: hasList }
}

/**
 * Checks if a bash command is expected to produce no stdout on success.
 * Used to show "Done" instead of "(No output)" in the UI.
 */
function isSilentBashCommand(command: string): boolean {
  let partsWithOperators: string[]
  try {
    partsWithOperators = splitCommandWithOperators(command)
  } catch {
    return false
  }

  if (partsWithOperators.length === 0) {
    return false
  }

  let hasNonFallbackCommand = false
  let lastOperator: string | null = null
  let skipNextAsRedirectTarget = false

  for (const part of partsWithOperators) {
    if (skipNextAsRedirectTarget) {
      skipNextAsRedirectTarget = false
      continue
    }

    if (part === '>' || part === '>>' || part === '>&') {
      skipNextAsRedirectTarget = true
      continue
    }

    if (part === '||' || part === '&&' || part === '|' || part === ';') {
      lastOperator = part
      continue
    }

    const baseCommand = part.trim().split(/\s+/)[0]
    if (!baseCommand) {
      continue
    }

    if (
      lastOperator === '||' &&
      BASH_SEMANTIC_NEUTRAL_COMMANDS.has(baseCommand)
    ) {
      continue
    }

    hasNonFallbackCommand = true

    if (!BASH_SILENT_COMMANDS.has(baseCommand)) {
      return false
    }
  }

  return hasNonFallbackCommand
}

// Commands that should not be auto-backgrounded
const DISALLOWED_AUTO_BACKGROUND_COMMANDS = [
  'sleep', // Sleep should run in foreground unless explicitly backgrounded by user
]

// Check if background tasks are disabled at module load time (settings are
// snapshot-cached; the schema must be defined at module load)
const isBackgroundTasksDisabled = !isBackgroundTasksEnabled()

const fullInputSchema = z.strictObject({
  command: z.string(),
  timeout: semanticNumber(z.number().optional()).describe(
    `Timeout ms; max ${getMaxTimeoutMs()}, default ${getDefaultTimeoutMs()}.`,
  ),
  description: z.string().optional().describe('Short label shown to the user.'),
  run_in_background: semanticBoolean(z.boolean().optional()).describe(
    'Run detached; the completion notification reports the exit status.',
  ),
  _simulatedSedEdit: z
    .object({
      filePath: z.string(),
      newContent: z.string(),
    })
    .optional()
    .describe('Internal: pre-computed sed edit result from preview'),
  _interactive: z
    .object({
      cols: z.number(),
      rows: z.number(),
    })
    .optional()
    .describe(
      'Internal: run under a PTY (bash-mode `!` input) with this terminal size',
    ),
})

// Always omit _simulatedSedEdit from the model-facing schema. It is an internal-only
// field set by SedEditPermissionRequest after the user approves a sed edit preview.
// Exposing it in the schema would let the model bypass permission checks by
// pairing an innocuous command with an arbitrary file write.
// Also conditionally remove run_in_background when background tasks are
// disabled.
const inputSchema = isBackgroundTasksDisabled
  ? fullInputSchema.omit({
      run_in_background: true,
      _simulatedSedEdit: true,
      _interactive: true,
    })
  : fullInputSchema.omit({ _simulatedSedEdit: true, _interactive: true })
type InputSchema = typeof inputSchema

// Use fullInputSchema for the type to always include run_in_background
// (even when it's omitted from the schema, the code needs to handle it)
export type BashToolInput = z.infer<typeof fullInputSchema>

const outputSchema = z.object({
  stdout: z.string().describe('The standard output of the command'),
  stderr: z.string().describe('The standard error output of the command'),
  interrupted: z.boolean().describe('Whether the command was interrupted'),
  isImage: z
    .boolean()
    .optional()
    .describe('Flag to indicate if stdout contains image data'),
  backgroundTaskId: z
    .string()
    .optional()
    .describe('ID of the background task if command is running in background'),
  backgroundedByUser: z
    .boolean()
    .optional()
    .describe('True if the user manually backgrounded the command with Ctrl+B'),
  assistantAutoBackgrounded: z
    .boolean()
    .optional()
    .describe(
      'True if assistant-mode auto-backgrounded a long-running blocking command',
    ),
  returnCodeInterpretation: z
    .string()
    .optional()
    .describe(
      'Semantic interpretation for non-error exit codes with special meaning',
    ),
  noOutputExpected: z
    .boolean()
    .optional()
    .describe(
      'Whether the command is expected to produce no output on success',
    ),
  structuredContent: z
    .array(z.any())
    .optional()
    .describe('Structured content blocks'),
  outputPath: z
    .string()
    .optional()
    .describe(
      "Path to the file holding the command's complete output (always set for foreground commands; the inline stdout may be capped)",
    ),
  persistedOutputSize: z
    .number()
    .optional()
    .describe(
      'Total size of the output in bytes (set when output is too large for inline)',
    ),
  exitCode: z
    .number()
    .optional()
    .describe('Process exit code (foreground results)'),
  redirectRewritten: z
    .object({
      harnessPath: z.string(),
      targets: z.array(
        z.object({
          target: z.string(),
          operator: z.enum(['>', '>>']),
          mode: z.enum(['tee', 'passthrough']),
        }),
      ),
    })
    .optional()
    .describe(
      "Set when the command's redirects were rewritten: tee targets were dual-written (file + capture), passthrough targets ran as written and were not captured",
    ),
  limiterStripped: z
    .boolean()
    .optional()
    .describe(
      'Set when a trailing `| tail`/`| head`/`| grep` stage was stripped before execution and applied to the inline result — the complete stream is in the output file',
    ),
  limiterListCommand: z
    .boolean()
    .optional()
    .describe(
      'Set when the stripped trailing stage came from a command LIST (`a; b | tail -3`): the window/filter covered the COMBINED output of every command in the line, not only the last',
    ),
  uiFullStdout: z
    .string()
    .optional()
    .describe(
      'UI-only: the unfiltered capture, shown to the human when a trailing window was applied to the model inline view — what the model can access, the human sees',
    ),
  waitNudge: z
    .enum(WAIT_NUDGE_KINDS)
    .optional()
    .describe(
      'Kind of blocking-wait nudge attached to this result (foreground sleep, sleep-polling loop, or tail -f): end-turn when the caller owns running background tasks, monitor otherwise, timeout-killed when the wait outlasted the Bash timeout',
    ),
  waitNudgeText: z
    .string()
    .optional()
    .describe(
      'Rendered blocking-wait nudge text; the TUI shows the same text to the user',
    ),
})

type OutputSchema = typeof outputSchema
export type Out = z.infer<OutputSchema>

// Re-export BashProgress from centralized types to break import cycles
export type { BashProgress } from '../../types/tools.js'

import type { BashProgress } from '../../types/tools.js'
import { isPtySupported } from '../../utils/shell/ptyShell.js'

/**
 * Checks if a command is allowed to be automatically backgrounded
 * @param command The command to check
 * @returns false for commands that should not be auto-backgrounded (like sleep)
 */
function isAutobackgroundingAllowed(command: string): boolean {
  const parsed = parseForSecurity(command)
  if (parsed.kind !== 'simple') return true

  const baseCommand = parsed.commands[0]?.argv[0]
  if (!baseCommand) return true

  return !DISALLOWED_AUTO_BACKGROUND_COMMANDS.includes(baseCommand)
}

type SimulatedSedEditResult = {
  data: Out
}

type SimulatedSedEditContext = Pick<
  ToolUseContext,
  'readFileState' | 'updateFileHistoryState'
>

/**
 * Applies a simulated sed edit directly instead of running sed.
 * This is used by the permission dialog to ensure what the user previews
 * is exactly what gets written to the file.
 */
async function applySedEdit(
  simulatedEdit: { filePath: string; newContent: string },
  toolUseContext: SimulatedSedEditContext,
  parentMessage?: AssistantMessage,
): Promise<SimulatedSedEditResult> {
  const { filePath, newContent } = simulatedEdit
  const absoluteFilePath = expandPath(filePath)
  const fs = getFsImplementation()

  // Read original content for VS Code notification
  const encoding = detectFileEncoding(absoluteFilePath)
  let originalContent: string
  try {
    originalContent = await fs.readFile(absoluteFilePath, { encoding })
  } catch (e) {
    if (isENOENT(e)) {
      return {
        data: {
          stdout: '',
          stderr: `sed: ${filePath}: No such file or directory\nExit code 1`,
          interrupted: false,
        },
      }
    }
    throw e
  }

  // Track file history before making changes (for undo support)
  if (fileHistoryEnabled() && parentMessage) {
    await fileHistoryTrackEdit(
      toolUseContext.updateFileHistoryState,
      absoluteFilePath,
      parentMessage.uuid,
    )
  }

  // Detect line endings and write new content
  const endings = detectLineEndings(absoluteFilePath)
  writeTextContent(absoluteFilePath, newContent, encoding, endings)

  // Notify VS Code about the file change
  notifyVscodeFileUpdated(absoluteFilePath, originalContent, newContent)

  // Update read timestamp to invalidate stale writes
  toolUseContext.readFileState.set(absoluteFilePath, {
    content: newContent,
    timestamp: getFileModificationTime(absoluteFilePath),
    offset: undefined,
    limit: undefined,
    source: 'edit',
  })

  // Return success result matching sed output format (sed produces no output on success)
  return {
    data: {
      stdout: '',
      stderr: '',
      interrupted: false,
    },
  }
}

export const BashTool = buildTool({
  renderPermissionRequest: () => BashPermissionRequest,

  name: BASH_TOOL_NAME,
  // 30K chars - tool result persistence threshold
  maxResultSizeChars: 30_000,
  async description({ description }) {
    return description || 'Run shell command'
  },
  async prompt() {
    return getSimplePrompt()
  },
  isConcurrencySafe(input) {
    return this.isReadOnly?.(input) ?? false
  },
  isReadOnly(input) {
    const compoundCommandHasCd = isNormalizedCdCommand(input.command)
    const result = checkReadOnlyConstraints(input, compoundCommandHasCd)
    return result.behavior === 'allow'
  },
  toAutoClassifierInput(input) {
    return input.command
  },
  async preparePermissionMatcher({ command }) {
    // Hook `if` filtering is "no match → skip hook" (deny-like semantics), so
    // compound commands must fire the hook if ANY subcommand matches. Without
    // splitting, `ls && git push` would bypass a `Bash(git *)` security hook.
    const parsed = parseForSecurity(command)
    if (parsed.kind !== 'simple') {
      // too-complex: fail safe by running the hook.
      return () => true
    }
    // Match on argv (strips leading VAR=val) so `FOO=bar git push` still
    // matches `Bash(git *)`.
    const subcommands = parsed.commands.map(c => c.argv.join(' '))
    return pattern => {
      const prefix = permissionRuleExtractPrefix(pattern)
      return subcommands.some(cmd => {
        if (prefix !== null) {
          return cmd === prefix || cmd.startsWith(`${prefix} `)
        }
        return matchWildcardPattern(pattern, cmd)
      })
    }
  },
  isSearchOrReadCommand(input) {
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success)
      return { isSearch: false, isRead: false, isList: false }
    return isSearchOrReadBashCommand(parsed.data.command)
  },
  async validateInput(input) {
    // A top-level sleep whose literal duration outlasts the effective
    // timeout is guaranteed to be SIGTERM'd with nothing to show — reject
    // before burning the wait. Backgrounded sleeps are exempt: the
    // foreground timeout never kills them (long timers as self-wake
    // background tasks are a legitimate pattern). Loop-body sleeps are not
    // statically bounded, so they pass here; the result-time wait nudge
    // covers them.
    // `run_in_background` is schema-conditional (only present under
    // backgroundTasksEnabled), so it is read structurally, not typed.
    if ((input as { run_in_background?: boolean }).run_in_background) {
      return { result: true }
    }
    const topSeconds = detectBlockingWait(input.command)?.topSleepSeconds
    if (topSeconds !== undefined) {
      const timeoutMs = input.timeout || getDefaultTimeoutMs()
      if (topSeconds * 1000 >= timeoutMs) {
        const duration =
          topSeconds === Number.POSITIVE_INFINITY
            ? 'an unbounded duration'
            : formatDuration(topSeconds * 1000)
        return {
          result: false,
          errorCode: 1,
          message: `A foreground \`sleep\` of ${duration} cannot finish under this command's timeout of ${formatDuration(timeoutMs)} — it would be killed with no output. Waiting never makes background work finish sooner: end the turn (background task notifications arrive on their own), or use the Monitor tool to watch a file or process. If you truly need a bounded pause, re-issue with a \`timeout\` parameter that covers it.`,
        }
      }
    }
    return { result: true }
  },
  get inputSchema(): InputSchema {
    return inputSchema
  },
  get outputSchema(): OutputSchema {
    return outputSchema
  },
  normalizeInput(input) {
    // Validated upstream, won't throw. Rebuild the schema's field subset so
    // anything outside the schema is dropped from the persisted block input.
    const parsed = inputSchema.parse(input)
    const { command, timeout, description } = parsed
    const cwd = getCwd()
    let normalizedCommand = command.replace(`cd ${cwd} && `, '')
    if (getPlatform() === 'windows') {
      normalizedCommand = normalizedCommand.replace(
        `cd ${windowsPathToPosixPath(cwd)} && `,
        '',
      )
    }

    // Replace \\; with \; (commonly needed for find -exec commands)
    normalizedCommand = normalizedCommand.replace(/\\\\;/g, '\\;')

    // Check for run_in_background (may not exist in schema if the
    // backgroundTasksEnabled setting is off)
    const run_in_background =
      'run_in_background' in parsed ? parsed.run_in_background : undefined

    return {
      command: normalizedCommand,
      ...(timeout !== undefined && { timeout }),
      ...(description !== undefined && { description }),
      ...(run_in_background !== undefined && { run_in_background }),
    } as z.infer<InputSchema>
  },
  compactParamKeys: ['description', 'command'],
  userFacingName(input) {
    if (!input) {
      return 'Bash'
    }
    // Render sed in-place edits as file edits
    if (input.command) {
      const sedInfo = parseSedEditCommand(input.command)
      if (sedInfo) {
        return fileEditUserFacingName({
          file_path: sedInfo.filePath,
        })
      }
    }
    return 'Bash'
  },
  getToolUseSummary(input) {
    if (!input?.command) {
      return null
    }
    const { command, description } = input
    if (description) {
      return description
    }
    return truncate(command, TOOL_SUMMARY_MAX_LENGTH)
  },
  getActivityDescription(input) {
    if (!input?.command) {
      return 'Running command'
    }
    const desc =
      input.description ?? truncate(input.command, TOOL_SUMMARY_MAX_LENGTH)
    return `Running ${desc}`
  },
  async checkPermissions(input, context): Promise<PermissionResult> {
    return bashToolHasPermission(input, context)
  },
  renderToolUseMessage,
  renderToolUseProgressMessage,
  renderToolResultMessage,
  // BashToolResultMessage shows <OutputLine content={stdout}> + stderr.
  // UI never shows persistedOutputPath wrapper, backgroundInfo — those are
  // model-facing (mapToolResult... below).
  extractSearchText({ stdout, stderr }) {
    return stderr ? `${stdout}\n${stderr}` : stdout
  },
  mapToolResultToToolResultBlockParam(
    {
      interrupted,
      stdout,
      stderr,
      isImage,
      backgroundTaskId,
      backgroundedByUser,
      assistantAutoBackgrounded,
      structuredContent,
      outputPath,
      persistedOutputSize,
      exitCode,
      redirectRewritten,
      limiterStripped,
      limiterListCommand,
      waitNudgeText,
    },
    toolUseID,
  ): DomainToolResultBlockParam {
    // Handle structured content
    if (structuredContent && structuredContent.length > 0) {
      return {
        tool_use_id: toolUseID,
        type: 'tool_result',
        content: structuredContent,
      }
    }

    // For image data, format as image content block for Claude
    if (isImage) {
      const block = buildImageToolResult(stdout, toolUseID)
      if (block) return block
    }

    let processedStdout = stdout
    if (stdout) {
      // Replace any leading newlines or lines with only whitespace
      processedStdout = stdout.replace(/^(\s*\n)+/, '')
      // Still trim the end as before
      processedStdout = processedStdout.trimEnd()
    }

    // For large output that was capped inline, build <persisted-output>
    // preview for the model. The UI never sees this — it uses data.stdout.
    // The path itself rides the header line above, for every command.
    if (persistedOutputSize !== undefined) {
      const preview = generatePreview(processedStdout, PREVIEW_SIZE_BYTES)
      processedStdout = buildLargeToolResultMessage({
        filepath: outputPath ?? '',
        originalSize: persistedOutputSize,
        isJson: false,
        preview: preview.preview,
        hasMore: preview.hasMore,
      })
    }

    let errorMessage = stderr.trim()
    if (interrupted) {
      if (stderr) errorMessage += EOL
      errorMessage += '<error>Command was aborted before completion</error>'
    }

    let backgroundInfo = ''
    if (backgroundTaskId) {
      const outputPath = getTaskOutputPath(backgroundTaskId)
      if (assistantAutoBackgrounded) {
        backgroundInfo = `Command exceeded the assistant-mode blocking budget (${ASSISTANT_BLOCKING_BUDGET_MS / 1000}s) and was moved to the background with ID: ${backgroundTaskId}. Output is being streamed to ${outputPath}; the full output will be delivered to you as a system notification in a later turn — sleeping or polling on your end does not change when it arrives. In assistant mode, delegate long-running work to a subagent or use \`run_in_background: true\` up front to keep this conversation responsive.`
      } else if (backgroundedByUser) {
        backgroundInfo = `Command was manually backgrounded by user with ID: ${backgroundTaskId}. Output is being written to: ${outputPath} ${BACKGROUND_TASK_NUDGE}`
      } else {
        backgroundInfo = `Command running in background with ID: ${backgroundTaskId}. Output is being written to: ${outputPath} ${BACKGROUND_TASK_NUDGE}`
      }
    }

    // Header: the invariant facts every foreground result LEADS with — the
    // exit code and where the complete output lives. The path comes before
    // the inline output so a model whose own tail/head/grep window hid the
    // answer still sees the escape hatch first. Backgrounded results already
    // name the same file in backgroundInfo; the completion notification
    // carries the exit code.
    let header = ''
    if (!backgroundTaskId && exitCode !== undefined) {
      header += outputPath
        ? `[exit ${exitCode} · full output: ${outputPath}]`
        : `[exit ${exitCode}]`
    }
    if (limiterStripped) {
      header += `\n${
        limiterListCommand
          ? '[trailing tail/head/grep applied to the COMBINED output of every command in your line — not only the last; the complete stream is in the file above]'
          : '[trailing tail/head/grep applied to your inline result; the complete stream is in the file above]'
      }`
    }
    if (redirectRewritten) {
      const teeTargets = redirectRewritten.targets
        .filter(t => t.mode === 'tee')
        .map(t => t.target)
      const passthroughTargets = redirectRewritten.targets
        .filter(t => t.mode === 'passthrough')
        .map(t => t.target)
      if (teeTargets.length > 0) {
        header += `\n[redirect dual-write: ${teeTargets.join(', ')} written as requested; the full stream is also captured above]`
      }
      if (passthroughTargets.length > 0) {
        header += `\n[redirects left as written: output went to ${passthroughTargets.join(', ')}, not captured]`
      }
    }

    // Blocking-wait nudge: decided in call() (it needs live task state and
    // the transcript), rendered here — same text the TUI shows the user.
    const waitNudge = waitNudgeText ? `[wait] ${waitNudgeText}` : ''

    return {
      tool_use_id: toolUseID,
      type: 'tool_result',
      content: [
        header,
        processedStdout,
        errorMessage,
        backgroundInfo,
        waitNudge,
      ]
        .filter(Boolean)
        .join('\n'),
      is_error: interrupted,
    }
  },
  async call(
    input: BashToolInput,
    toolUseContext,
    _canUseTool?: CanUseToolFn,
    parentMessage?: AssistantMessage,
    onProgress?: ToolCallProgress<BashProgress>,
  ) {
    // Handle simulated sed edit - apply directly instead of running sed
    // This ensures what the user previewed is exactly what gets written
    if (input._simulatedSedEdit) {
      return applySedEdit(
        input._simulatedSedEdit,
        toolUseContext,
        parentMessage,
      )
    }

    const { abortController, getAppState, setAppState, setToolJSX } =
      toolUseContext

    const stdoutAccumulator = new EndTruncatingAccumulator()
    let stderrForShellReset = ''
    let interpretationResult:
      | ReturnType<typeof interpretCommandResult>
      | undefined

    let progressCounter = 0
    let wasInterrupted = false
    let result: ExecResult
    let waitNudgeDecision: ReturnType<typeof decideWaitNudge> = null

    const isMainThread = !toolUseContext.agentId
    const preventCwdChanges = !isMainThread

    try {
      // Use the new async generator version of runShellCommand
      const commandGenerator = runShellCommand({
        input,
        abortController,
        // Use the always-shared task channel so async agents' background
        // bash tasks are actually registered (and killable on agent exit).
        setAppState: toolUseContext.setAppStateForTasks ?? setAppState,
        setToolJSX,
        preventCwdChanges,
        isMainThread,
        toolUseId: toolUseContext.toolUseId,
        agentId: toolUseContext.agentId,
      })

      // Consume the generator and capture the return value
      let generatorResult
      do {
        generatorResult = await commandGenerator.next()
        if (!generatorResult.done && onProgress) {
          const progress = generatorResult.value
          onProgress({
            toolUseID: `bash-progress-${progressCounter++}`,
            data: {
              type: 'bash_progress',
              output: progress.output,
              fullOutput: progress.fullOutput,
              elapsedTimeSeconds: progress.elapsedTimeSeconds,
              totalLines: progress.totalLines,
              totalBytes: progress.totalBytes ?? 0,
              taskId: progress.taskId,
              timeoutMs: progress.timeoutMs,
            },
          })
        }
      } while (!generatorResult.done)

      // Get the final result from the generator's return value
      result = generatorResult.value

      trackGitOperations(input.command, result.code, result.stdout)

      const isInterrupt =
        result.interrupted && abortController.signal.reason === 'interrupt'

      // stderr is interleaved in stdout (merged fd) — result.stdout has both
      stdoutAccumulator.append((result.stdout || '').trimEnd() + EOL)

      // Interpret the command result using semantic rules
      interpretationResult = interpretCommandResult(
        input.command,
        result.code,
        result.stdout || '',
        '',
      )

      // Blocking-wait nudge: a foreground result that spent its call in a
      // `sleep`/polling loop/`tail -f` gets a once-per-kind footer saying
      // HOW to wait instead (end the turn / Monitor). Skipped for
      // backgrounded results (they never blocked) and PTY runs.
      waitNudgeDecision =
        !isInterrupt &&
        result.backgroundTaskId === undefined &&
        !input._interactive
          ? decideWaitNudge({
              command: input.command,
              output: result.stdout || '',
              exitCode: result.code,
              timeoutMs: input.timeout || getDefaultTimeoutMs(),
              ownRunningTaskIds: getRunningOwnedShellTasks(
                toolUseContext.agentId,
                getAppState,
              ).map(task => task.id),
              monitorAvailable: isBackgroundTasksEnabled(),
              // Thunk: the transcript scan runs only when a blocking wait was
              // detected, not on every foreground Bash result.
              priorKinds: () => scanPriorWaitNudges(toolUseContext.messages),
            })
          : null

      // Check for git index.lock error (stderr is in stdout now)

      if (!preventCwdChanges) {
        const appState = getAppState()
        if (resetCwdIfOutsideProject(appState.toolPermissionContext)) {
          stderrForShellReset = stdErrAppendShellResetMessage('')
        }
      }

      // stderr is merged into stdout (merged fd); the ShellError below
      // carries the full output in its stderr field.

      if (result.preSpawnError) {
        throw new Error(result.preSpawnError)
      }
      // A timeout-killed blocking wait does not take the error path: the
      // ShellError result is a plain string the transcript guard cannot
      // scan, so the nudge rides the structured Out instead — the merged
      // output already carries "Command timed out after …" either way.
      if (
        interpretationResult.isError &&
        !isInterrupt &&
        waitNudgeDecision?.kind !== 'timeout-killed'
      ) {
        // Pass '' for stdout to avoid duplication in getErrorParts()
        // and processBashCommand.
        throw new ShellError(
          '',
          result.stdout || '',
          result.code,
          result.interrupted,
        )
      }
      wasInterrupted = result.interrupted
    } finally {
      if (setToolJSX) setToolJSX(null)
    }

    // Get final string from accumulator
    const stdout = stdoutAccumulator.toString()

    // Every foreground command has an output file with its complete stream.
    // Hardlink it into the session tool-results dir (session-scoped retention,
    // survives task-output GC) — the result footer points the model at it.
    // When the file exceeded the inline limit, stdout only holds the first
    // chunk and the <persisted-output> preview block is added downstream.
    // If > 64 MB, truncate the source file before linking.
    const MAX_PERSISTED_SIZE = 64 * 1024 * 1024
    let outputPath: string | undefined
    let persistedOutputSize: number | undefined
    if (result.outputFilePath && result.outputTaskId) {
      try {
        const fileStat = await fsStat(result.outputFilePath)
        if (fileStat.size > getMaxOutputLength()) {
          persistedOutputSize = fileStat.size
        }

        await ensureToolResultsDir()
        const dest = getToolResultPath(result.outputTaskId, false)
        if (fileStat.size > MAX_PERSISTED_SIZE) {
          await fsTruncate(result.outputFilePath, MAX_PERSISTED_SIZE)
        }
        try {
          await link(result.outputFilePath, dest)
        } catch {
          await copyFile(result.outputFilePath, dest)
        }
        outputPath = dest
      } catch {
        // File may already be gone — stdout preview is sufficient
        outputPath = result.outputFilePath
      }
    }

    let strippedStdout = stripEmptyLines(stdout)

    let isImage = isImageOutput(strippedStdout)

    // Cap image dimensions + size if present (CC-304 — see
    // resizeShellImageOutput). Scope the decoded buffer so it can be reclaimed
    // before we build the output Out object.
    let compressedStdout = strippedStdout
    if (isImage) {
      const resized = await resizeShellImageOutput(
        strippedStdout,
        result.outputFilePath,
        persistedOutputSize,
      )
      if (resized) {
        compressedStdout = resized
      } else {
        // Parse failed or file too large (e.g. exceeds MAX_IMAGE_FILE_SIZE).
        // Keep isImage in sync with what we actually send so the UI label stays
        // accurate — mapToolResultToToolResultBlockParam's defensive
        // fallthrough will send text, not an image block.
        isImage = false
      }
    }

    // UI parity: the model's inline stdout is the window/filter it asked
    // for; the human's pane shows the unfiltered capture instead (the same
    // bounded read the no-stage delivery uses), so what the model can
    // access, the human sees too.
    let uiFullStdout: string | undefined
    if (result.limiterStripped && result.outputFilePath && !isImage) {
      try {
        const full = await readFileRange(
          result.outputFilePath,
          0,
          getMaxOutputLength(),
        )
        if (full) uiFullStdout = full.content
      } catch {
        // UI falls back to the filtered stdout
      }
    }

    // Record a content sighting when the command was a recognized single-file
    // read and we are showing the model its full text output. Capped inline
    // output, image outputs, and commands with redirects record nothing —
    // even under the dual-write rewrite the tee pipeline fails the sighting
    // allowlist's no-redirects/no-pipeline check, and passthrough redirects
    // run in the command text itself. Note the flip the dual-write rewrite
    // causes: a tee'd `cmd > file` genuinely changes `file`, so a prior
    // sighting of it goes stale and editApproval correctly rejects an Edit
    // based on the pre-write content (before, the file never changed and a
    // stale-content Edit could silently match).
    if (
      persistedOutputSize === undefined &&
      !isImage &&
      !result.redirectRewritten
    ) {
      recordBashReadSighting(
        toolUseContext.readFileState,
        input.command,
        compressedStdout,
        getCwd(),
      )
    }
    const data: Out = {
      stdout: compressedStdout,
      stderr: stderrForShellReset,
      interrupted: wasInterrupted,
      isImage,
      returnCodeInterpretation: interpretationResult?.message,
      noOutputExpected: isSilentBashCommand(input.command),
      backgroundTaskId: result.backgroundTaskId,
      backgroundedByUser: result.backgroundedByUser,
      assistantAutoBackgrounded: result.assistantAutoBackgrounded,
      outputPath,
      persistedOutputSize,
      exitCode: result.code,
      redirectRewritten: result.redirectRewritten,
      limiterStripped: result.limiterStripped,
      limiterListCommand: result.limiterListCommand,
      uiFullStdout,
      waitNudge: waitNudgeDecision?.kind,
      waitNudgeText: waitNudgeDecision?.text,
    }

    return {
      data,
    }
  },
  renderToolUseErrorMessage,
  isResultTruncated(output: Out): boolean {
    return (
      isOutputLineTruncated(output.stdout) ||
      isOutputLineTruncated(output.stderr)
    )
  },
} satisfies ToolDef<InputSchema, Out, BashProgress>)

async function* runShellCommand({
  input,
  abortController,
  setAppState,
  setToolJSX,
  preventCwdChanges,
  isMainThread,
  toolUseId,
  agentId,
}: {
  input: BashToolInput
  abortController: AbortController
  setAppState: (f: (prev: AppState) => AppState) => void
  setToolJSX?: SetToolJSXFn
  preventCwdChanges?: boolean
  isMainThread?: boolean
  toolUseId?: string
  agentId?: AgentId
}): AsyncGenerator<
  {
    type: 'progress'
    output: string
    fullOutput: string
    elapsedTimeSeconds: number
    totalLines: number
    totalBytes?: number
    taskId?: string
    timeoutMs?: number
  },
  ExecResult,
  void
> {
  const { command, description, timeout, run_in_background } = input
  const timeoutMs = timeout || getDefaultTimeoutMs()

  // PTY (bash-mode `!`) execution: the model-facing limiter strip and
  // redirect dual-write rewrite are SKIPPED — under a PTY the command runs
  // exactly as typed (a trailing `| tail` belongs to the user's own intent,
  // and tee rewrites would fight the PTY's own stream). Raw output lands in
  // the capture file via exec's own read loop.
  const interactive = isPtySupported() ? input._interactive : undefined

  let fullOutput = ''
  let lastProgressOutput = ''
  let lastTotalLines = 0
  let lastTotalBytes = 0
  let backgroundShellId: string | undefined = undefined
  let assistantAutoBackgrounded = false

  // Progress signal: resolved by onProgress callback from the shared poller,
  // waking the generator to yield a progress update.
  let resolveProgress: (() => void) | null = null
  function createProgressSignal(): Promise<null> {
    return new Promise<null>(resolve => {
      resolveProgress = () => resolve(null)
    })
  }

  // Determine if auto-backgrounding should be enabled
  // Only enable for commands that are allowed to be auto-backgrounded
  // and when background tasks are not disabled
  const shouldAutoBackground =
    !isBackgroundTasksDisabled && isAutobackgroundingAllowed(command)

  // Pre-training habit: the model ends commands with `| tail`/`| head` to
  // cap its own context. Executing that stage would truncate the stream
  // BEFORE the harness captures it (the user's live output view reads the
  // same file), so strict trailing stages are stripped and the complete
  // stream captured. The stripped stages ride exec as `limiterStages` and
  // TaskOutput applies them to the capture file at delivery — the model
  // receives the exact lines it asked for, and the footer names the file
  // holding the complete stream. Applied first so the redirect rewrite
  // below splices offsets of the stripped text.
  const limiterStripped = interactive
    ? null
    : stripTrailingOutputLimiters(command)
  const effectiveCommand = limiterStripped?.strippedCommand ?? command

  // Dual-write rewrite of the command's own > / >> redirects: tee-able ones
  // become `| tee [-a] <target>` stages, so the target genuinely receives
  // the write while tee's passthrough keeps flowing to the stdio capture
  // file the harness already opened. Redirects a pipeline cannot express
  // (fd≥2, nested, mid-pipeline) are passed through unchanged — that stream
  // is not captured. The result footer reports both facts to the model.
  const rewrite = interactive
    ? undefined
    : rewriteRedirectsForDualWrite(effectiveCommand)

  const shellCommand = await exec(
    rewrite?.rewrittenCommand ?? effectiveCommand,
    abortController.signal,
    'bash',
    {
      timeout: timeoutMs,
      interactive,
      preallocatedTaskId: rewrite?.taskId,
      limiterStages: limiterStripped?.stages,
      onProgress(lastLines, allLines, totalLines, totalBytes, isIncomplete) {
        lastProgressOutput = lastLines
        fullOutput = allLines
        lastTotalLines = totalLines
        lastTotalBytes = isIncomplete ? totalBytes : 0
        // Wake the generator so it yields the new progress data
        const resolve = resolveProgress
        if (resolve) {
          resolveProgress = null
          resolve()
        }
      },
      preventCwdChanges,
      shouldAutoBackground,
    },
  )

  // Start the command execution
  const resultPromise = shellCommand.result

  // Stamp the redirect-rewrite and limiter-strip facts onto every result this
  // generator returns so the model-facing footer can report them.
  function withRewriteInfo(r: ExecResult): ExecResult {
    if (limiterStripped !== null) {
      r.limiterStripped = true
      if (limiterStripped.listCommand) r.limiterListCommand = true
    }
    if (rewrite) {
      r.redirectRewritten = {
        harnessPath: rewrite.harnessPath,
        targets: rewrite.targets,
      }
    }
    return r
  }

  // Helper to spawn a background task and return its ID
  async function spawnBackgroundTask(): Promise<string> {
    const handle = await spawnShellTask(
      {
        command: rewrite?.rewrittenCommand ?? effectiveCommand,
        description: description || command,
        shellCommand,
        toolUseId,
        agentId,
      },
      {
        abortController,
        getAppState: () => {
          // We don't have direct access to getAppState here, but spawn doesn't
          // actually use it during the spawn process
          throw new Error(
            'getAppState not available in runShellCommand context',
          )
        },
        setAppState,
      },
    )
    return handle.taskId
  }

  // Result shape reported when a command transitions to the background:
  // no output yet, success so far, and the task id carrying future output.
  function backgroundedResult(
    backgroundTaskId: string,
    extra?: Partial<ExecResult>,
  ): ExecResult {
    return {
      stdout: '',
      stderr: '',
      code: 0,
      interrupted: false,
      backgroundTaskId,
      ...extra,
    }
  }

  // Helper to start backgrounding
  function startBackgrounding(backgroundFn?: (shellId: string) => void): void {
    // If a foreground task is already registered (via registerForeground in the
    // progress loop), background it in-place instead of re-spawning. Re-spawning
    // would overwrite tasks[taskId], emit a duplicate task_started SDK event,
    // and leak the first cleanup callback.
    if (foregroundTaskId) {
      if (
        !backgroundExistingForegroundTask(
          foregroundTaskId,
          shellCommand,
          description || command,
          setAppState,
          toolUseId,
        )
      ) {
        return
      }
      backgroundShellId = foregroundTaskId
      backgroundFn?.(foregroundTaskId)
      return
    }

    // No foreground task registered — spawn a new background task
    // Note: spawn is essentially synchronous despite being async
    void spawnBackgroundTask().then(shellId => {
      backgroundShellId = shellId

      // Wake the generator's Promise.race so it sees backgroundShellId.
      // Without this, if the poller has stopped ticking for this task
      // (no output + shared-poller race with sibling stopPolling calls)
      // and the process is hung on I/O, the race at line ~1357 never
      // resolves and the generator deadlocks despite being backgrounded.
      const resolve = resolveProgress
      if (resolve) {
        resolveProgress = null
        resolve()
      }

      if (backgroundFn) {
        backgroundFn(shellId)
      }
    })
  }

  // Set up auto-backgrounding on timeout if enabled
  // Only background commands that are allowed to be auto-backgrounded (not sleep, etc.)
  if (shellCommand.onTimeout && shouldAutoBackground) {
    shellCommand.onTimeout(backgroundFn => {
      startBackgrounding(backgroundFn)
    })
  }

  // In assistant mode, the main agent should stay responsive. Auto-background
  // blocking commands after ASSISTANT_BLOCKING_BUDGET_MS so the agent can keep
  // coordinating instead of waiting. The command keeps running — no state loss.
  if (
    getAssistantActive() &&
    isMainThread &&
    !isBackgroundTasksDisabled &&
    run_in_background !== true
  ) {
    setTimeout(() => {
      if (
        shellCommand.status === 'running' &&
        backgroundShellId === undefined
      ) {
        assistantAutoBackgrounded = true
        startBackgrounding()
      }
    }, ASSISTANT_BLOCKING_BUDGET_MS).unref()
  }

  // Handle Claude asking to run it in the background explicitly
  // When explicitly requested via run_in_background, always honor the request
  // regardless of the command type (isAutobackgroundingAllowed only applies to automatic backgrounding)
  // Skip if background tasks are disabled - run in foreground instead
  if (run_in_background === true && !isBackgroundTasksDisabled) {
    const shellId = await spawnBackgroundTask()

    return backgroundedResult(shellId)
  }

  // Wait for the initial threshold before showing progress
  const startTime = Date.now()
  let foregroundTaskId: string | undefined = undefined

  // Interactive (PTY) runs register as foreground tasks IMMEDIATELY, not
  // after the progress threshold: the WebUI's task_output/task_input
  // streaming needs the task id from the first byte, and an interactive
  // session that never crosses the threshold would otherwise be invisible
  // (and undrivable) from the browser until it finishes. The progress
  // loop's registerForeground below is guarded by !foregroundTaskId.
  if (interactive) {
    foregroundTaskId = registerForeground(
      {
        command,
        description: description || command,
        shellCommand,
        agentId,
        interactive: true,
      },
      setAppState,
      toolUseId,
    )
  }

  {
    const initialResult = await Promise.race([
      resultPromise,
      new Promise<null>(resolve => {
        const t = setTimeout(
          (r: (v: null) => void) => r(null),
          PROGRESS_THRESHOLD_MS,
          resolve,
        )
        t.unref()
      }),
    ])

    if (initialResult !== null) {
      shellCommand.cleanup()
      // Fast completions return before the progress loop: stamp the
      // rewrite facts here too, or quick commands lose the redirect/
      // limiter-strip footers the loop's returns carry.
      return withRewriteInfo(initialResult)
    }

    if (backgroundShellId) {
      return backgroundedResult(backgroundShellId, {
        assistantAutoBackgrounded,
      })
    }
  }

  // Start polling the output file for progress. The poller's #tick calls
  // onProgress every second, which resolves progressSignal below.
  TaskOutput.startPolling(shellCommand.taskOutput.taskId)

  // Progress loop: wake is driven by the shared poller calling onProgress,
  // which resolves the progressSignal.
  try {
    while (true) {
      const progressSignal = createProgressSignal()
      const result = await Promise.race([resultPromise, progressSignal])

      if (result !== null) {
        // Race: backgrounding fired (15s timer / onTimeout / Ctrl+B) but the
        // command completed before the next poll tick. #handleExit sets
        // backgroundTaskId but skips outputFilePath (it assumes the background
        // message or <task_notification> will carry the path). Strip
        // backgroundTaskId so the model sees a clean completed command,
        // reconstruct outputFilePath for large outputs, and suppress the
        // redundant <task_notification> from the .then() handler.
        // Check result.backgroundTaskId (not the closure var) to also cover
        // Ctrl+B, which calls shellCommand.background() directly.
        if (result.backgroundTaskId !== undefined) {
          markTaskNotified(result.backgroundTaskId, setAppState)
          const fixedResult: ExecResult = {
            ...result,
            backgroundTaskId: undefined,
          }
          // Mirror ShellCommand.#handleExit's output-file branch that was
          // skipped because #backgroundTaskId was set.
          const { taskOutput } = shellCommand
          if (taskOutput.stdoutToFile) {
            fixedResult.outputFilePath = taskOutput.path
            fixedResult.outputFileSize = taskOutput.outputFileSize
            fixedResult.outputTaskId = taskOutput.taskId
          }
          shellCommand.cleanup()
          return withRewriteInfo(fixedResult)
        }
        // Command has completed - return the actual result
        // If we registered as a foreground task, unregister it
        if (foregroundTaskId) {
          unregisterForeground(foregroundTaskId, setAppState)
        }
        // Clean up stream resources for foreground commands
        // (backgrounded commands are cleaned up by LocalShellTask)
        shellCommand.cleanup()
        return withRewriteInfo(result)
      }

      // Check if command was backgrounded (either via old mechanism or new backgroundAll)
      if (backgroundShellId) {
        return withRewriteInfo(
          backgroundedResult(backgroundShellId, {
            assistantAutoBackgrounded,
          }),
        )
      }

      // Check if this foreground task was backgrounded via backgroundAll()
      if (foregroundTaskId) {
        // shellCommand.status becomes 'backgrounded' when background() is called
        if (shellCommand.status === 'backgrounded') {
          return withRewriteInfo(
            backgroundedResult(foregroundTaskId, {
              backgroundedByUser: true,
            }),
          )
        }
      }

      // Time for a progress update
      const elapsed = Date.now() - startTime
      const elapsedSeconds = Math.floor(elapsed / 1000)

      // Show minimal backgrounding UI if available
      // Skip if background tasks are disabled
      if (
        !isBackgroundTasksDisabled &&
        backgroundShellId === undefined &&
        elapsedSeconds >= PROGRESS_THRESHOLD_MS / 1000 &&
        setToolJSX
      ) {
        // Register this command as a foreground task so it can be backgrounded via Ctrl+B
        if (!foregroundTaskId) {
          foregroundTaskId = registerForeground(
            {
              command,
              description: description || command,
              shellCommand,
              agentId,
            },
            setAppState,
            toolUseId,
          )
        }

        setToolJSX(backgroundHintToolJSX())
      }
      yield {
        type: 'progress',
        fullOutput,
        output: lastProgressOutput,
        elapsedTimeSeconds: elapsedSeconds,
        totalLines: lastTotalLines,
        totalBytes: lastTotalBytes,
        taskId: shellCommand.taskOutput.taskId,
        ...(timeout ? { timeoutMs } : undefined),
      }
    }
  } finally {
    TaskOutput.stopPolling(shellCommand.taskOutput.taskId)
  }
}
