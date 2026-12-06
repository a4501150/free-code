// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import {
  toolMatchesName,
  type Tools,
  type ToolUseContext,
  type ToolPermissionContext,
} from '../Tool.js'
import {
  FileReadTool,
  MaxFileReadTokenExceededError,
  type Output as FileReadToolOutput,
  readImageWithTokenBudget,
} from '../tools/FileReadTool/FileReadTool.js'
import { getCompanionIntroAttachment } from '../buddy/prompt.js'
import { FileTooLargeError, readFileInRange } from './readFileInRange.js'
import { expandPath } from './path.js'
import { countCharInString } from './stringUtils.js'
import { count, uniq } from './array.js'
import { getFsImplementation } from './fsOperations.js'
import { readdir, stat } from 'fs/promises'
import type { IDESelection } from '../types/ide.js'
import type { AgentId } from '../types/ids.js'
import type { AppState } from '../state/AppStateStore.js'
import { BASH_TOOL_NAME } from '../tools/BashTool/toolName.js'
import { SEND_MESSAGE_TOOL_NAME } from '../tools/SendMessageTool/constants.js'
import { FINISH_RUN_TOOL_NAME } from '../tools/FinishRunTool/constants.js'
import { POWERSHELL_TOOL_NAME } from '../tools/PowerShellTool/toolName.js'
import {
  getCommitAndPRInstructions,
  BASH_MULTILINE_SYNTAX,
  POWERSHELL_MULTILINE_SYNTAX,
} from '../tools/shared/gitInstructions.js'
import { SKILL_TOOL_NAME } from '../tools/SkillTool/constants.js'
import { getPlanFilePath, getPlan } from './plans.js'
import {
  type PlanModeRenderContext,
  snapshotPlanModeRenderContext,
} from './planMode.js'
import { getConnectedIdeName } from './ide.js'
import {
  filterInjectedMemoryFiles,
  getUserConditionalRules,
  getMemoryFiles,
  getMemoryFilesForNestedDirectory,
  getConditionalRulesForCwdLevelDirectory,
  type MemoryFileInfo,
} from './claudemd.js'
import { dirname, parse, relative, resolve } from 'path'
import { getCwd } from 'src/utils/cwd.js'
import { logError } from './log.js'
import { logAntError } from './debug.js'
import { isENOENT, toError } from './errors.js'
import type { DiagnosticFile } from '../services/diagnosticTracking.js'
import { diagnosticTracker } from '../services/diagnosticTracking.js'
import type {
  DomainBase64Source,
  DomainUserContentBlock,
  DomainUserImageBlock,
} from 'src/types/domain.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  MessageOrigin,
} from 'src/types/message.js'
import {
  type QueuedCommand,
  getImagePasteIds,
  isValidImagePaste,
} from 'src/types/textInputTypes.js'
import { createHash, randomUUID, type UUID } from 'crypto'
import {
  getSettings_DEPRECATED,
  getInitialSettings,
} from './settings/settings.js'
import {
  writeToolCatalog,
  type CatalogServerSnapshot,
  type CatalogManifest,
} from '../services/toolCatalog/writer.js'
import {
  partitionToolsByCatalogDir,
  knownServersByCatalogDir,
  subsetDescriptions,
  projectCatalogDir,
  projectCatalogStatePath,
} from '../services/toolCatalog/scopes.js'
import {
  isToolExposedToModel,
  mcpToolCatalogDisabled,
} from '../services/toolCatalog/exposure.js'
import { prependBullets } from '../constants/prompts.js'
import { buildAssistantModeBlock } from '../assistant/index.js'
import { getAssistantDailyLogPath } from '../memdir/memdir.js'
import { isBriefEnabled } from '../tools/BriefTool/BriefTool.js'
import { getSnippetForTwoFileDiff } from 'src/tools/FileEditTool/utils.js'
import { maybeResizeAndDownsampleImageBlock } from './imageResizer.js'
import type { PastedContent } from './config.js'
import { getGlobalConfig } from './config.js'
import { type ReadResourceResult } from '@modelcontextprotocol/client'
import { getSkillToolCommands } from '../commands.js'
import type { Command } from '../types/command.js'
import {
  getProjectRoot,
  getIsNonInteractiveSession,
} from '../bootstrap/state.js'
import {
  formatCommandsWithinBudget,
  formatSkillNamesOnly,
} from '../tools/SkillTool/prompt.js'
import { getContextWindowForModel } from './context.js'
import * as autoModeStateNs from './permissions/autoModeState.js'
import {
  MAX_LINES_TO_READ,
  FILE_READ_TOOL_NAME,
} from 'src/tools/FileReadTool/prompt.js'
import { getDefaultFileReadingLimits } from 'src/tools/FileReadTool/limits.js'
import { cacheKeys, type FileStateCache } from './fileStateCache.js'
import {
  createAbortController,
  createChildAbortController,
} from './abortController.js'
import { isAbortError } from './errors.js'
import {
  getFileModificationTimeAsync,
  isFileWithinReadSizeLimit,
} from './file.js'
import type { AgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'
import { filterAgentsByMcpRequirements } from '../tools/AgentTool/loadAgentsDir.js'
import {
  AGENT_TOOL_NAME,
  VERIFICATION_AGENT_TYPE,
} from '../tools/AgentTool/constants.js'
import { VERIFY_PLAN_EXECUTION_TOOL_NAME } from '../tools/VerifyPlanExecutionTool/constants.js'
import { ASK_USER_QUESTION_TOOL_NAME } from '../tools/AskUserQuestionTool/prompt.js'
import {
  formatAgentLine,
  shouldInjectAgentListInMessages,
} from '../tools/AgentTool/prompt.js'
import { filterDeniedAgents } from './permissions/permissions.js'
import { mcpInfoFromString } from '../services/mcp/mcpStringUtils.js'
import {
  getScratchpadDir,
  isScratchpadEnabled,
  matchingRuleForInput,
  pathInAllowedWorkingPath,
} from './permissions/filesystem.js'
import { isCoordinatorMode } from '../coordinator/coordinatorModeGate.js'
import { buildCoordinatorModeBlock } from '../coordinator/coordinatorMode.js'
import {
  generateTaskAttachments,
  applyTaskOffsetsAndEvictions,
} from './task/framework.js'
import { getTaskOutputPath } from './task/diskOutput.js'
import {
  drainPendingMessages,
  isLocalAgentTask,
} from '../tasks/LocalAgentTask/LocalAgentTask.js'
import type { TaskType, TaskStatus } from '../Task.js'
import {
  getOriginalCwd,
  getSessionId,
  getSdkBetas,
  getTotalCostUSD,
  getTotalOutputTokens,
  hasExitedPlanModeInSession,
  setHasExitedPlanMode,
  needsPlanModeExitAttachment,
  setNeedsPlanModeExitAttachment,
  needsAutoModeExitAttachment,
  setNeedsAutoModeExitAttachment,
  getLastEmittedDate,
  setLastEmittedDate,
  getAssistantActive,
} from '../bootstrap/state.js'
import type { QuerySource } from '../constants/querySource.js'
import { getMcpInstructionsDelta } from './mcpInstructionsDelta.js'
import { SYSTEM_CONTEXT_KEYS } from '../context.js'
import type { MCPServerConnection } from '../services/mcp/types.js'
import type {
  HookEvent,
  SyncHookJSONOutput,
} from 'src/structuredProtocol/index.js'
import {
  checkForAsyncHookResponses,
  removeDeliveredAsyncHooks,
} from './hooks/AsyncHookRegistry.js'
import { logForDebugging } from './debug.js'
import { extractTextContent, getUserMessageText } from './messages.js'
import { isHumanTurn } from './messagePredicates.js'
import { isEnvTruthy } from './envUtils.js'
import { feature } from 'bun:bundle'
import { flushOnDateChange } from '../services/sessionTranscript/sessionTranscript.js'
import { hasUltrathinkKeyword, isUltrathinkEnabled } from './thinking.js'
import { tokenCountFromLastAPIResponse } from './tokens.js'
import { getConfiguredContextWindowSize } from '../services/compact/autoCompact.js'
import {
  hasInstructionsLoadedHook,
  executeInstructionsLoadedHooks,
  type HookBlockingError,
  type InstructionsMemoryType,
} from './hooks.js'
import { jsonStringify } from './slowOperations.js'
import { isPDFExtension } from './pdfUtils.js'
import { getLocalISODate } from '../constants/common.js'
import { getPDFPageCount } from './pdf.js'
import { PDF_AT_MENTION_INLINE_THRESHOLD } from '../constants/apiLimits.js'
import { findRelevantMemories } from '../memdir/findRelevantMemories.js'
import { memoryAge, memoryFreshnessText } from '../memdir/memoryAge.js'
import {
  getAutoMemPath,
  getAutoMemEntrypoint,
  isAutoMemoryEnabled,
} from '../memdir/paths.js'
import { getAgentMemoryDir } from '../tools/AgentTool/agentMemory.js'
import { listTasks, getTaskListId } from './tasks.js'
import type { Task } from './taskSchemas.js'
import { TASK_CREATE_TOOL_NAME } from '../tools/TaskCreateTool/constants.js'
import { TASK_UPDATE_TOOL_NAME } from '../tools/TaskUpdateTool/constants.js'

export const PLAN_MODE_ATTACHMENT_CONFIG = {
  TURNS_BETWEEN_ATTACHMENTS: 5,
  FULL_REMINDER_EVERY_N_ATTACHMENTS: 5,
} as const

export const STALE_TASK_LIST_CONFIG = {
  ROUNDS_SINCE_TASK_WRITE: 10,
  ROUNDS_BETWEEN_REMINDERS: 20,
} as const

// Descriptions and metadata are excluded: an attachment is retained forever.
export type StaleTaskListItem = {
  id: string
  subject: string
  status: Exclude<Task['status'], 'completed'>
  owner?: string
  blockedBy: string[]
}

export const AUTO_MODE_ATTACHMENT_CONFIG = {
  TURNS_BETWEEN_ATTACHMENTS: 5,
  FULL_REMINDER_EVERY_N_ATTACHMENTS: 5,
} as const

// Defaults raised — the previous 200-line / 4KB caps were calibrated for a
// much smaller context era and silently dropped most CLAUDE.md files.
// Truncation is still possible via `maxMemoryFileLines` /
// `maxMemoryFileBytes` in freecode.json for users who want aggressive caps.
const MAX_MEMORY_LINES_DEFAULT = 5000
const MAX_MEMORY_BYTES_DEFAULT = 100_000

function getMaxMemoryLines(): number {
  return (
    getSettings_DEPRECATED()?.maxMemoryFileLines ?? MAX_MEMORY_LINES_DEFAULT
  )
}
function getMaxMemoryBytes(): number {
  return (
    getSettings_DEPRECATED()?.maxMemoryFileBytes ?? MAX_MEMORY_BYTES_DEFAULT
  )
}

export const RELEVANT_MEMORIES_CONFIG = {
  // Per-turn cap (5 × 4KB = 20KB) bounds a single injection, but over a
  // long session the selector keeps surfacing distinct files — ~26K tokens/
  // session observed in prod.  Cap the cumulative bytes: once hit, stop
  // prefetching entirely.  Budget is ~3 full injections; after that the
  // most-relevant memories are already in context.  Scanning messages
  // (rather than tracking in toolUseContext) means compact naturally
  // resets the counter — old attachments are gone from context, so
  // re-surfacing is valid.
  MAX_SESSION_BYTES: 60 * 1024,
} as const

export type FileAttachment = {
  type: 'file'
  filename: string
  content: FileReadToolOutput
  /**
   * Whether the file was truncated due to size limits
   */
  truncated?: boolean
  /** Path relative to CWD at creation time, for stable display */
  displayPath: string
}

export type CompactFileReferenceAttachment = {
  type: 'compact_file_reference'
  filename: string
  /** Path relative to CWD at creation time, for stable display */
  displayPath: string
}

export type PDFReferenceAttachment = {
  type: 'pdf_reference'
  filename: string
  pageCount: number
  fileSize: number
  /** Path relative to CWD at creation time, for stable display */
  displayPath: string
}

export type AlreadyReadFileAttachment = {
  type: 'already_read_file'
  filename: string
  content: FileReadToolOutput
  /**
   * Whether the file was truncated due to size limits
   */
  truncated?: boolean
  /** Path relative to CWD at creation time, for stable display */
  displayPath: string
}

export type AgentMentionAttachment = {
  type: 'agent_mention'
  agentType: string
}

export type AsyncHookResponseAttachment = {
  type: 'async_hook_response'
  processId: string
  hookName: string
  hookEvent: HookEvent | 'StatusLine' | 'FileSuggestion'
  toolName?: string
  response: SyncHookJSONOutput
  stdout: string
  stderr: string
  exitCode?: number
}

export type HookAttachment =
  | HookCancelledAttachment
  | {
      type: 'hook_blocking_error'
      blockingError: HookBlockingError
      hookName: string
      toolUseID: string
      hookEvent: HookEvent
    }
  | {
      /**
       * A UserPromptSubmit hook blocked the prompt before it entered the
       * transcript. content carries the blocking reason AND the original
       * prompt (the user message itself is erased by the block), so the
       * renderer and API replay both show what was rejected.
       */
      type: 'hook_blocking'
      content: string
      hookName: string
      toolUseID: string
      hookEvent: HookEvent
    }
  | HookNonBlockingErrorAttachment
  | HookErrorDuringExecutionAttachment
  | {
      type: 'hook_stopped_continuation'
      message: string
      hookName: string
      toolUseID: string
      hookEvent: HookEvent
    }
  | HookSuccessAttachment
  | {
      type: 'hook_additional_context'
      content: string[]
      hookName: string
      toolUseID: string
      hookEvent: HookEvent
    }
  | HookSystemMessageAttachment
  | HookPermissionDecisionAttachment

export type HookPermissionDecisionAttachment = {
  type: 'hook_permission_decision'
  decision: 'allow' | 'deny'
  toolUseID: string
  hookEvent: HookEvent
}

export type HookSystemMessageAttachment = {
  type: 'hook_system_message'
  content: string
  hookName: string
  toolUseID: string
  hookEvent: HookEvent
}

export type HookCancelledAttachment = {
  type: 'hook_cancelled'
  hookName: string
  toolUseID: string
  hookEvent: HookEvent
  command?: string
  durationMs?: number
}

export type HookErrorDuringExecutionAttachment = {
  type: 'hook_error_during_execution'
  content: string
  hookName: string
  toolUseID: string
  hookEvent: HookEvent
  command?: string
  durationMs?: number
}

export type HookSuccessAttachment = {
  type: 'hook_success'
  content: string
  hookName: string
  toolUseID: string
  hookEvent: HookEvent
  stdout?: string
  stderr?: string
  exitCode?: number
  command?: string
  durationMs?: number
}

export type HookNonBlockingErrorAttachment = {
  type: 'hook_non_blocking_error'
  hookName: string
  stderr: string
  stdout: string
  exitCode: number
  toolUseID: string
  hookEvent: HookEvent
  command?: string
  durationMs?: number
}

export type Attachment =
  /**
   * User at-mentioned the file
   */
  | FileAttachment
  | CompactFileReferenceAttachment
  | PDFReferenceAttachment
  | AlreadyReadFileAttachment
  /**
   * An at-mentioned file was edited
   */
  | {
      type: 'edited_text_file'
      filename: string
      snippet: string
    }
  | {
      type: 'edited_image_file'
      filename: string
      content: FileReadToolOutput
    }
  | {
      type: 'directory'
      path: string
      content: string
      /** Path relative to CWD at creation time, for stable display */
      displayPath: string
    }
  | {
      type: 'selected_lines_in_ide'
      ideName: string
      lineStart: number
      lineEnd: number
      filename: string
      content: string
      /** Path relative to CWD at creation time, for stable display */
      displayPath: string
    }
  | {
      type: 'opened_file_in_ide'
      filename: string
    }
  | {
      type: 'nested_memory'
      path: string
      content: MemoryFileInfo
      /** Path relative to CWD at creation time, for stable display */
      displayPath: string
    }
  | {
      type: 'relevant_memories'
      memories: {
        path: string
        content: string
        mtimeMs: number
        /**
         * Pre-computed header string (age + path prefix).  Computed once
         * at attachment-creation time so the rendered bytes are stable
         * across turns — recomputing memoryAge(mtimeMs) at render time
         * calls Date.now(), so "saved 3 days ago" becomes "saved 4 days
         * ago" across turns → different bytes → prompt cache bust.
         * Optional for backward compat with resumed sessions; render
         * path falls back to recomputing if missing.
         */
        header?: string
        /**
         * lineCount when the file was truncated by readMemoriesForSurfacing,
         * else undefined. Threaded to the readFileState write so
         * getChangedFiles skips truncated memories (partial content would
         * yield a misleading diff).
         */
        limit?: number
      }[]
    }
  | {
      type: 'dynamic_skill'
      skillDir: string
      skillNames: string[]
      /** Path relative to CWD at creation time, for stable display */
      displayPath: string
    }
  | {
      type: 'skill_listing'
      content: string
      skillCount: number
      isInitial: boolean
    }
  | {
      type: 'queued_command'
      prompt:
        | string
        | Array<DomainUserContentBlock>
        | Array<DomainUserContentBlock>
      source_uuid?: UUID
      imagePasteIds?: number[]
      /** Original queue mode — 'prompt' for user messages, 'task-notification' for system events */
      commandMode?: string
      /** Provenance carried from QueuedCommand so mid-turn drains preserve it */
      origin?: MessageOrigin
      /** Carried from QueuedCommand.isMeta — distinguishes human-typed from system-injected */
      isMeta?: boolean
    }
  | {
      type: 'diagnostics'
      files: DiagnosticFile[]
      isNew: boolean
    }
  | {
      type: 'plan_mode'
      reminderType: 'full' | 'sparse'
      isSubAgent?: boolean
      planFilePath: string
      planExists: boolean
      /**
       * Snapshotted at attachment creation time so re-rendering this
       * attachment on later turns doesn't drift when subscription tier or
       * project config changes mid-session — drift would bust the prompt
       * cache prefix. Optional for backwards compatibility with attachments
       * loaded from older transcripts; render path falls back to live values.
       */
      renderContext?: PlanModeRenderContext
    }
  | {
      type: 'plan_mode_reentry'
      planFilePath: string
    }
  | {
      type: 'plan_mode_exit'
      planFilePath: string
      planExists: boolean
    }
  | {
      type: 'auto_mode'
      reminderType: 'full' | 'sparse'
    }
  | {
      type: 'auto_mode_exit'
    }
  | {
      type: 'critical_system_reminder'
      content: string
    }
  | {
      type: 'plan_file_reference'
      planFilePath: string
      planContent: string
    }
  | {
      type: 'mcp_resource'
      server: string
      uri: string
      name: string
      description?: string
      content: ReadResourceResult
    }
  | {
      type: 'command_permissions'
      allowedTools: string[]
      model?: string
    }
  | AgentMentionAttachment
  | {
      type: 'task_status'
      taskId: string
      taskType: TaskType
      status: TaskStatus
      description: string
      deltaSummary: string | null
      outputFilePath?: string
      // local_bash only: the command line and whether it's a monitor-kind
      // shell. Lets the post-compact re-announce name the exact command —
      // the spawn tool_result (which carried them) was compacted away.
      command?: string
      kind?: 'bash' | 'monitor'
    }
  | AsyncHookResponseAttachment
  | {
      type: 'token_usage'
      used: number
      total: number
      remaining: number
    }
  | {
      type: 'budget_usd'
      used: number
      total: number
      remaining: number
    }
  | {
      type: 'structured_output'
      data: unknown
    }
  | HookAttachment
  | {
      type: 'invoked_skills'
      skills: Array<{
        name: string
        path: string
        content: string
      }>
    }
  | {
      type: 'verify_plan_reminder'
    }
  | {
      type: 'max_turns_reached'
      maxTurns: number
      turnCount: number
    }
  | {
      // Internal signal: the model called FinishRun; query ends the loop and
      // runAgent consumes this. Never rendered to the API.
      type: 'end_turn_requested'
    }
  | {
      type: 'current_session_memory'
      content: string
      path: string
      tokenCount: number
    }
  | {
      type: 'stale_task_list'
      roundsSinceTaskWrite: number
      openTasks: StaleTaskListItem[]
    }
  | {
      type: 'date_change'
      newDate: string
    }
  | {
      type: 'user_context_snapshot'
      renderedContent: string
      entries: Array<{ key: string; value: string }>
      domain?: UserContextDomain
    }
  | {
      type: 'user_context_delta'
      /** Absent on pre-domain attachments read from old transcripts. */
      domain?: UserContextDomain
      replacements: Array<{ key: string; value: string }>
      removals: string[]
    }
  | {
      type: 'ultrathink_effort'
      level: 'high'
    }
  | {
      // The lazily-exposed built-ins deferred to the catalog; MCP servers
      // ride mcp_tools_delta. ToolSearch-era rows sharing this tag lack
      // `builtins` and render inert.
      type: 'deferred_tools_delta'
      generation: number
      /** Catalog snapshot at announce time; scanned back to diff changes. */
      builtins: string[]
      builtinsAdded: string[]
      builtinsRemoved: string[]
    }
  | {
      type: 'mcp_tools_delta'
      generation: number
      /** Catalog snapshot at announce time; scanned back to diff changes. */
      servers: CatalogAnnouncementServer[]
      addedNames: string[]
      changedNames: string[]
      removedNames: string[]
    }
  | {
      type: 'agent_listing_delta'
      addedTypes: string[]
      addedLines: string[]
      removedTypes: string[]
      /** True when this is the first announcement in the conversation */
      isInitial: boolean
    }
  | {
      type: 'mcp_instructions_delta'
      addedNames: string[]
      addedBlocks: string[]
      removedNames: string[]
    }
  | {
      type: 'session_guidance'
      /** Fully rendered block; replaced wholesale when tool gating changes. */
      text: string
    }
  | {
      type: 'git_instructions'
      /** Fully rendered commit/PR block; multi-line syntax follows the
       * shell tools in the pool. */
      text: string
    }
  | {
      type: 'assistant_mode'
      /** Fully rendered block (autonomy, brief, memory policy). */
      text: string
    }
  | {
      type: 'coordinator_mode'
      /** Fully rendered delegation-guidance block; coordinator mode is this
       * carrier plus the normal prompt/pool — no system-prompt branch. */
      text: string
    }
  | {
      type: 'bagel_console'
      errorCount: number
      warningCount: number
      sample: string
    }
  | {
      type: 'companion_intro'
      name: string
      species: string
    }

/** Handle for a keystroke-time prefetch of the input-scoped attachment trio. */
export type UserInputAttachmentPrefetch = {
  input: string
  promise: Promise<Attachment[]>
  /**
   * Files the prefetch surfaced into ITS detached context's
   * nestedMemoryAttachmentTriggers. getAttachments merges these into the
   * live context so nested_memory still processes @-mentioned files.
   */
  triggers: Set<string>
  abortController: AbortController
}

export type GetAttachmentsOptions = {
  skipSkillDiscovery?: boolean
  precomputedUserInput?: UserInputAttachmentPrefetch
}

const USER_INPUT_PREFETCH_DEBOUNCE_MS = 150
let pendingUserInputPrefetch: UserInputAttachmentPrefetch | null = null
let userInputPrefetchTimer: ReturnType<typeof setTimeout> | undefined

function clearPendingUserInputPrefetch(): void {
  if (userInputPrefetchTimer !== undefined) {
    clearTimeout(userInputPrefetchTimer)
    userInputPrefetchTimer = undefined
  }
  if (pendingUserInputPrefetch) {
    pendingUserInputPrefetch.abortController.abort()
    pendingUserInputPrefetch = null
  }
}

/**
 * The input-scoped attachment trio (at-mentions, MCP resources, agent
 * mentions), factored out so the keystroke prefetch and the submit-time
 * fallback compute exactly the same thing. maybe() never rejects, so the
 * returned promise always resolves (possibly to []).
 */
function computeUserInputAttachments(
  input: string,
  context: ToolUseContext,
): Promise<Attachment[]> {
  return Promise.all([
    maybe('at_mentioned_files', () => processAtMentionedFiles(input, context)),
    maybe('mcp_resources', () => processMcpResourceAttachments(input, context)),
    maybe('agent_mentions', () =>
      Promise.resolve(
        processAgentMentions(
          input,
          context.options.agentDefinitions.activeAgents,
        ),
      ),
    ),
  ]).then(results => results.flat() as Attachment[])
}

/**
 * Starts (debounced) the keystroke-time prefetch of the input-scoped
 * attachment trio so submit-time getAttachments() consumes settled work
 * instead of paying first-read latency inside the turn. Called from
 * PromptInput onChange; consumed by processUserInput via
 * takeUserInputAttachmentPrefetch(). Settle-and-poll like
 * startRelevantMemoryPrefetch, but a single-slot registry keyed on the
 * draft text instead of a handle threaded through query.ts — the draft
 * itself is the cache key, and stale drafts are aborted on the next
 * keystroke.
 */
export function startUserInputAttachmentPrefetch(
  input: string,
  getToolUseContext: (
    messages: Message[],
    newMessages: Message[],
    abortController: AbortController,
    mainLoopModel: string,
  ) => ToolUseContext,
  messages: Message[],
  mainLoopModel: string,
): void {
  // Slash drafts compute attachments inside getMessagesForSlashCommand, and
  // every member of the trio fires only on '@' tokens — skip (and expire any
  // stale prefetch) for everything else.
  if (
    input.startsWith('/') ||
    !input.includes('@') ||
    getInitialSettings().attachmentsEnabled === false ||
    isEnvTruthy(process.env.CLAUDE_CODE_SIMPLE)
  ) {
    clearPendingUserInputPrefetch()
    return
  }
  clearPendingUserInputPrefetch()
  userInputPrefetchTimer = setTimeout(() => {
    userInputPrefetchTimer = undefined
    const abortController = createAbortController()
    const timeoutId = setTimeout(ac => ac.abort(), 1000, abortController)
    const triggers = new Set<string>()
    const base = getToolUseContext(messages, [], abortController, mainLoopModel)
    const handle: UserInputAttachmentPrefetch = {
      input,
      promise: computeUserInputAttachments(input, {
        ...base,
        abortController,
        nestedMemoryAttachmentTriggers: triggers,
      }).finally(() => clearTimeout(timeoutId)),
      triggers,
      abortController,
    }
    pendingUserInputPrefetch = handle
  }, USER_INPUT_PREFETCH_DEBOUNCE_MS)
}

/**
 * Consumes the keystroke prefetch for the exact submitted draft. Returns
 * undefined (after expiring any stored handle) when the draft changed —
 * the caller then computes fresh, exactly like the pre-prefetch path.
 */
export function takeUserInputAttachmentPrefetch(
  input: string,
): UserInputAttachmentPrefetch | undefined {
  if (userInputPrefetchTimer !== undefined) {
    clearTimeout(userInputPrefetchTimer)
    userInputPrefetchTimer = undefined
  }
  const handle = pendingUserInputPrefetch
  pendingUserInputPrefetch = null
  if (!handle || handle.input !== input) {
    handle?.abortController.abort()
    return undefined
  }
  return handle
}

/**
 * Generates attachments in response to the submitted user message (and for
 * slash-command prompts). The input-scoped group is prefetched at keystroke
 * time — see startUserInputAttachmentPrefetch.
 */
export async function getAttachments(
  input: string | null,
  toolUseContext: ToolUseContext,
  ideSelection: IDESelection | null,
  queuedCommands: QueuedCommand[],
  messages?: Message[],
  querySource?: QuerySource,
  options?: GetAttachmentsOptions,
): Promise<Attachment[]> {
  if (
    getInitialSettings().attachmentsEnabled === false ||
    isEnvTruthy(process.env.CLAUDE_CODE_SIMPLE)
  ) {
    // query.ts:removeFromQueue dequeues these unconditionally after
    // getAttachmentMessages runs — returning [] here silently drops them.
    // Coworker runs with --bare and depends on task-notification for
    // mid-tool-call notifications from Local*Task/Remote*Task.
    return getQueuedCommandAttachments(queuedCommands)
  }

  const abortController = createAbortController()
  const timeoutId = setTimeout(ac => ac.abort(), 1000, abortController)
  const context = { ...toolUseContext, abortController }

  const isMainThread = !toolUseContext.agentId

  // Attachments which are added in response to on user input. The REPL
  // prefetched this group while the user typed; consume the settled work
  // when the draft matches, and compute inline otherwise (slash prompts,
  // -p mode, drafts that changed since the prefetch fired).
  const prefetched = input ? options?.precomputedUserInput : undefined
  if (prefetched && toolUseContext.nestedMemoryAttachmentTriggers) {
    // The prefetch ran against its own detached context; carry the files it
    // surfaced into the live context so nested_memory below still processes
    // them (same ordering guarantee the inline path provides).
    for (const trigger of prefetched.triggers) {
      toolUseContext.nestedMemoryAttachmentTriggers.add(trigger)
    }
  }
  const userInputAttachments: Promise<Attachment[]>[] = prefetched
    ? [prefetched.promise]
    : input
      ? [computeUserInputAttachments(input, context)]
      : []

  // Process user input attachments first (includes @mentioned files)
  // This ensures files are added to nestedMemoryAttachmentTriggers before nested_memory processes them
  const userAttachmentResults = await Promise.all(userInputAttachments)

  // One catalog write and diff serve both carriers; each maybe() entry
  // takes its own slice (their ordering positions differ, and either slice
  // can be empty while the other announces).
  const catalogDeltas = computeToolCatalogDeltas(toolUseContext, messages)

  // Thread-safe attachments available in sub-agents
  // NOTE: These must be created AFTER userInputAttachments completes to ensure
  // nestedMemoryAttachmentTriggers is populated before getNestedMemoryAttachments runs
  const allThreadAttachments = [
    // queuedCommands is already agent-scoped by the drain gate in query.ts —
    // main thread gets agentId===undefined, subagents get their own agentId.
    // Must run for all threads or subagent notifications drain into the void
    // (removed from queue by removeFromQueue but never attached).
    maybe('queued_commands', () => getQueuedCommandAttachments(queuedCommands)),
    maybe('date_change', () =>
      Promise.resolve(getDateChangeAttachments(messages)),
    ),
    maybe('ultrathink_effort', () =>
      Promise.resolve(getUltrathinkEffortAttachment(input)),
    ),
    // Context-group ordering (same in compact.ts re-announce and the
    // runAgent.ts turn-0 seed): assistant_mode and coordinator_mode (both
    // main-thread only, so absent from the seed), git_instructions,
    // companion_intro,
    // deferred_tools_delta (built-ins only move with settings, so
    // they sit ahead of the mid-session-fragile MCP pair),
    // mcp_instructions_delta, mcp_tools_delta, agent_listing_delta, then
    // skill_listing, and session_guidance (plus its agentId-gated subagent
    // twin) LAST — with the session-context insert
    // (insertUserContextFromSnapshot) guidance and context are the final two
    // injections ahead of the user message. When announced with user input on
    // the main thread, hoistContextGroupAttachments moves this whole group
    // ahead of the user message; the mid-turn drain in query.ts keeps
    // re-announcements after the tool results.
    maybe('assistant_mode', () =>
      Promise.resolve(getAssistantModeAttachment(toolUseContext, messages)),
    ),
    // Memory files surfaced next to the assistant_mode carrier so the
    // assistant can Read/Edit them by path (same main-thread gate).
    maybe('assistant_context_files', () =>
      getAssistantContextFileAttachments(toolUseContext, messages),
    ),
    maybe('coordinator_mode', () =>
      Promise.resolve(getCoordinatorModeAttachment(toolUseContext, messages)),
    ),
    maybe('git_instructions', () =>
      Promise.resolve(getGitInstructionsAttachment(toolUseContext, messages)),
    ),
    maybe('companion_intro', () =>
      Promise.resolve(getCompanionIntroAttachment(messages)),
    ),
    maybe('deferred_tools_delta', async () => (await catalogDeltas).deferred),
    maybe('mcp_instructions_delta', () =>
      Promise.resolve(
        getMcpInstructionsDeltaAttachment(
          toolUseContext.options.mcpClients,
          toolUseContext.options.tools,
          messages,
        ),
      ),
    ),
    maybe('mcp_tools_delta', async () => (await catalogDeltas).mcp),
    maybe('agent_listing_delta', () =>
      Promise.resolve(getAgentListingDeltaAttachment(toolUseContext, messages)),
    ),
    maybe('changed_files', () => getChangedFiles(context)),
    maybe('nested_memory', () => getNestedMemoryAttachments(context)),
    // relevant_memories moved to async prefetch (startRelevantMemoryPrefetch)
    maybe('dynamic_skill', () => getDynamicSkillAttachments(context)),
    maybe('skill_listing', () => getSkillListingAttachments(context)),
    // Guidance rides LAST in the group: with the session-context insert
    // (insertUserContextFromSnapshot) guidance and context are the final two
    // injections the model reads before the user's message.
    maybe('session_guidance', () =>
      Promise.resolve(getSessionGuidanceAttachment(toolUseContext, messages)),
    ),
    // Subagent twin of session_guidance (same carrier type, agentId-gated):
    // announces at the worker's first tool round and re-arms after
    // compaction; the runAgent turn-0 seed usually wins the race and the
    // scan dedupes.
    maybe('subagent_guidance', () =>
      Promise.resolve(getSubagentGuidanceAttachment(toolUseContext, messages)),
    ),
    maybe('plan_mode', () => getPlanModeAttachments(messages, toolUseContext)),
    maybe('plan_mode_exit', () =>
      getPlanModeExitAttachment(messages, toolUseContext),
    ),
    maybe('auto_mode', () => getAutoModeAttachments(messages, toolUseContext)),
    maybe('auto_mode_exit', () =>
      getAutoModeExitAttachment(messages, toolUseContext),
    ),
    maybe('stale_task_list', () =>
      getStaleTaskListAttachment(messages ?? [], toolUseContext),
    ),
    maybe('agent_pending_messages', async () =>
      getAgentPendingMessageAttachments(toolUseContext),
    ),
    maybe('critical_system_reminder', () =>
      Promise.resolve(
        getCriticalSystemReminderAttachment(toolUseContext, messages),
      ),
    ),
  ]

  // Attachments which are semantically only for the main conversation or don't have concurrency-safe implementations
  const mainThreadAttachments = isMainThread
    ? [
        maybe('ide_selection', async () =>
          getSelectedLinesFromIDE(ideSelection, toolUseContext),
        ),
        maybe('ide_opened_file', async () =>
          getOpenedFileFromIDE(ideSelection, toolUseContext),
        ),
        maybe('diagnostics', async () =>
          getDiagnosticAttachments(toolUseContext),
        ),
        maybe('unified_tasks', async () =>
          getUnifiedTaskAttachments(toolUseContext),
        ),
        maybe('async_hook_responses', async () =>
          getAsyncHookResponseAttachments(),
        ),
        maybe('token_usage', async () =>
          Promise.resolve(
            getTokenUsageAttachment(
              messages ?? [],
              toolUseContext.options.mainLoopModel,
            ),
          ),
        ),
        maybe('budget_usd', async () =>
          Promise.resolve(
            getMaxBudgetUsdAttachment(toolUseContext.options.maxBudgetUsd),
          ),
        ),
        ...(feature('VERIFY_PLAN')
          ? [
              maybe('verify_plan_reminder', async () =>
                getVerifyPlanReminderAttachment(messages, toolUseContext),
              ),
            ]
          : []),
      ]
    : []

  // Process thread and main thread attachments in parallel (no dependencies between them)
  const [threadAttachmentResults, mainThreadAttachmentResults] =
    await Promise.all([
      Promise.all(allThreadAttachments),
      Promise.all(mainThreadAttachments),
    ])

  clearTimeout(timeoutId)
  // Defensive: a getter leaking [undefined] crashes .map(a => a.type) below.
  const merged: Attachment[] = [
    ...userAttachmentResults.flat(),
    ...threadAttachmentResults.flat(),
    ...mainThreadAttachmentResults.flat(),
  ] as Attachment[]
  return merged.filter(a => a !== undefined && a !== null)
}

async function maybe<A>(label: string, f: () => Promise<A[]>): Promise<A[]> {
  try {
    return await f()
  } catch (e) {
    logError(e)
    // For Ant users, log the full error to help with debugging
    logAntError(`Attachment error in ${label}`, e)

    return []
  }
}

const INLINE_NOTIFICATION_MODES = new Set(['prompt', 'task-notification'])

export async function getQueuedCommandAttachments(
  queuedCommands: QueuedCommand[],
): Promise<Attachment[]> {
  if (!queuedCommands) {
    return []
  }
  // Include both 'prompt' and 'task-notification' commands as attachments.
  // While a query is active the queue processor cannot run, so this mid-turn
  // gate is the only drain — skipping it would strand notifications in the
  // queue for the rest of the turn.
  const filtered = queuedCommands.filter(_ =>
    INLINE_NOTIFICATION_MODES.has(_.mode),
  )
  return Promise.all(
    filtered.map(async _ => {
      const imageBlocks = await buildImageContentBlocks(_.pastedContents)
      let prompt:
        | string
        | Array<DomainUserContentBlock>
        | Array<DomainUserContentBlock> = _.value
      if (imageBlocks.length > 0) {
        // Build content block array with text + images so the model sees them
        const textValue =
          typeof _.value === 'string'
            ? _.value
            : extractTextContent(_.value, '\n')
        prompt = [{ type: 'text' as const, text: textValue }, ...imageBlocks]
      }
      return {
        type: 'queued_command' as const,
        prompt,
        source_uuid: _.uuid,
        imagePasteIds: getImagePasteIds(_.pastedContents),
        commandMode: _.mode,
        origin: _.origin,
        isMeta: _.isMeta,
      }
    }),
  )
}

export function getAgentPendingMessageAttachments(
  toolUseContext: ToolUseContext,
): Attachment[] {
  const agentId = toolUseContext.agentId
  if (!agentId) return []
  const drained = drainPendingMessages(
    agentId,
    toolUseContext.getAppState,
    toolUseContext.setAppStateForTasks ?? toolUseContext.setAppState,
  )
  return drained.map(msg => ({
    type: 'queued_command' as const,
    prompt: msg,
    origin: { kind: 'coordinator' as const },
    isMeta: true,
  }))
}

/**
 * Pending SendMessage count for an agent — read-only, unlike
 * getAgentPendingMessageAttachments which drains. The park loop polls it
 * as its wake predicate for incoming coordinator traffic.
 */
export function getAgentPendingMessageCount(
  agentId: AgentId,
  getAppState: () => AppState,
): number {
  const task = getAppState().tasks[agentId]
  return task && isLocalAgentTask(task) ? task.pendingMessages.length : 0
}

async function buildImageContentBlocks(
  pastedContents: Record<number, PastedContent> | undefined,
): Promise<DomainUserImageBlock[]> {
  if (!pastedContents) {
    return []
  }
  const imageContents = Object.values(pastedContents).filter(isValidImagePaste)
  if (imageContents.length === 0) {
    return []
  }
  const results = await Promise.all(
    imageContents.map(async img => {
      const imageBlock: DomainUserImageBlock = {
        type: 'image',
        source: {
          type: 'base64',
          media_type: (img.mediaType ||
            'image/png') as DomainBase64Source['media_type'],
          data: img.content,
        },
      }
      const resized = await maybeResizeAndDownsampleImageBlock(imageBlock)
      return resized.block
    }),
  )
  return results
}

function getPlanModeAttachmentTurnCount(messages: Message[]): {
  turnCount: number
  foundPlanModeAttachment: boolean
} {
  let turnsSinceLastAttachment = 0
  let foundPlanModeAttachment = false

  // Iterate backwards to find most recent plan_mode attachment.
  // Count HUMAN turns (non-meta, non-tool-result user messages), not assistant
  // messages — the tool loop in query.ts calls getAttachmentMessages on every
  // tool round, so counting assistant messages would fire the reminder every
  // 5 tool calls instead of every 5 human turns.
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]

    if (
      message?.type === 'user' &&
      !message.isMeta &&
      !hasToolResultContent(message.message.content)
    ) {
      turnsSinceLastAttachment++
    } else if (
      message?.type === 'attachment' &&
      (message.attachment.type === 'plan_mode' ||
        message.attachment.type === 'plan_mode_reentry')
    ) {
      foundPlanModeAttachment = true
      break
    }
  }

  return { turnCount: turnsSinceLastAttachment, foundPlanModeAttachment }
}

/**
 * Count plan_mode attachments since the last plan_mode_exit (or from start if no exit).
 * This ensures the full/sparse cycle resets when re-entering plan mode.
 */
function countPlanModeAttachmentsSinceLastExit(messages: Message[]): number {
  let count = 0
  // Iterate backwards - if we hit a plan_mode_exit, stop counting
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.type === 'attachment') {
      if (message.attachment.type === 'plan_mode_exit') {
        break // Stop counting at the last exit
      }
      if (message.attachment.type === 'plan_mode') {
        count++
      }
    }
  }
  return count
}

async function getPlanModeAttachments(
  messages: Message[] | undefined,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const appState = toolUseContext.getAppState()
  const permissionContext = appState.toolPermissionContext
  if (permissionContext.mode !== 'plan') {
    return []
  }

  // Check if we should attach based on turn count (except for first turn)
  if (messages && messages.length > 0) {
    const { turnCount, foundPlanModeAttachment } =
      getPlanModeAttachmentTurnCount(messages)
    // Only throttle if we've already sent a plan_mode attachment before
    // On first turn in plan mode, always attach
    if (
      foundPlanModeAttachment &&
      turnCount < PLAN_MODE_ATTACHMENT_CONFIG.TURNS_BETWEEN_ATTACHMENTS
    ) {
      return []
    }
  }

  const planFilePath = getPlanFilePath(toolUseContext.agentId)
  const existingPlan = getPlan(toolUseContext.agentId)

  const attachments: Attachment[] = []

  // Check for re-entry: flag is set AND plan file exists
  if (hasExitedPlanModeInSession() && existingPlan !== null) {
    attachments.push({ type: 'plan_mode_reentry', planFilePath })
    setHasExitedPlanMode(false) // Clear flag - one-time guidance
  }

  // Determine if this should be a full or sparse reminder
  // Full reminder on 1st, 6th, 11th... (every Nth attachment)
  const attachmentCount =
    countPlanModeAttachmentsSinceLastExit(messages ?? []) + 1
  const reminderType: 'full' | 'sparse' =
    attachmentCount %
      PLAN_MODE_ATTACHMENT_CONFIG.FULL_REMINDER_EVERY_N_ATTACHMENTS ===
    1
      ? 'full'
      : 'sparse'

  // Always add the main plan_mode attachment
  attachments.push({
    type: 'plan_mode',
    reminderType,
    isSubAgent: !!toolUseContext.agentId,
    planFilePath,
    planExists: existingPlan !== null,
    renderContext: snapshotPlanModeRenderContext(),
  })

  return attachments
}

/**
 * Returns a plan_mode_exit attachment if we just exited plan mode.
 * This is a one-time notification to tell the model it's no longer in plan mode.
 */
export async function getPlanModeExitAttachment(
  messages: Message[] | undefined,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  // Only trigger if the flag is set (we just exited plan mode)
  if (!needsPlanModeExitAttachment()) {
    return []
  }

  const appState = toolUseContext.getAppState()
  if (appState.toolPermissionContext.mode === 'plan') {
    setNeedsPlanModeExitAttachment(false)
    return []
  }

  // Clear the flag - this is a one-time notification
  setNeedsPlanModeExitAttachment(false)

  // Stateless-scan gate: announce the exit only when the transcript actually
  // carries a plan_mode announcement the model saw. Tab-cycling through plan
  // mode without a request in between sets the transition flag but never
  // emits the enter attachment — announcing that exit would tell the model
  // it left a plan mode it never entered.
  if (countPlanModeAttachmentsSinceLastExit(messages ?? []) === 0) {
    return []
  }

  const planFilePath = getPlanFilePath(toolUseContext.agentId)
  const planExists = getPlan(toolUseContext.agentId) !== null

  // Note: skill discovery does NOT fire on plan exit. By the time the plan is
  // written, it's too late — the model should have had relevant skills WHILE
  // planning. The user_message signal already fires on the request that
  // triggers planning ("plan how to deploy this"), which is the right moment.
  return [{ type: 'plan_mode_exit', planFilePath, planExists }]
}

function getAutoModeAttachmentTurnCount(messages: Message[]): {
  turnCount: number
  foundAutoModeAttachment: boolean
} {
  let turnsSinceLastAttachment = 0
  let foundAutoModeAttachment = false

  // Iterate backwards to find most recent auto_mode attachment.
  // Count HUMAN turns (non-meta, non-tool-result user messages), not assistant
  // messages — the tool loop in query.ts calls getAttachmentMessages on every
  // tool round, so a single human turn with 100 tool calls would fire ~20
  // reminders if we counted assistant messages. Auto mode's target use case is
  // long agentic sessions, where this accumulated 60-105× per session.
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]

    if (
      message?.type === 'user' &&
      !message.isMeta &&
      !hasToolResultContent(message.message.content)
    ) {
      turnsSinceLastAttachment++
    } else if (
      message?.type === 'attachment' &&
      message.attachment.type === 'auto_mode'
    ) {
      foundAutoModeAttachment = true
      break
    } else if (
      message?.type === 'attachment' &&
      message.attachment.type === 'auto_mode_exit'
    ) {
      // Exit resets the throttle — treat as if no prior attachment exists
      break
    }
  }

  return { turnCount: turnsSinceLastAttachment, foundAutoModeAttachment }
}

/**
 * Count auto_mode attachments since the last auto_mode_exit (or from start if no exit).
 * This ensures the full/sparse cycle resets when re-entering auto mode.
 */
function countAutoModeAttachmentsSinceLastExit(messages: Message[]): number {
  let count = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.type === 'attachment') {
      if (message.attachment.type === 'auto_mode_exit') {
        break
      }
      if (message.attachment.type === 'auto_mode') {
        count++
      }
    }
  }
  return count
}

async function getAutoModeAttachments(
  messages: Message[] | undefined,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const appState = toolUseContext.getAppState()
  const permissionContext = appState.toolPermissionContext
  // Plan mode supplies its own behavioral guidance via the plan-mode reminder.
  // The auto-mode template ("execute immediately", "do not enter plan mode")
  // contradicts plan mode, so we only emit auto-mode attachments when the user
  // is actually in `auto`. The classifier's effect on plan mode is a
  // permission-layer concern handled elsewhere.
  const inAuto = permissionContext.mode === 'auto'
  if (!inAuto) {
    return []
  }

  // Check if we should attach based on turn count (except for first turn)
  if (messages && messages.length > 0) {
    const { turnCount, foundAutoModeAttachment } =
      getAutoModeAttachmentTurnCount(messages)
    // Only throttle if we've already sent an auto_mode attachment before
    // On first turn in auto mode, always attach
    if (
      foundAutoModeAttachment &&
      turnCount < AUTO_MODE_ATTACHMENT_CONFIG.TURNS_BETWEEN_ATTACHMENTS
    ) {
      return []
    }
  }

  // Determine if this should be a full or sparse reminder
  const attachmentCount =
    countAutoModeAttachmentsSinceLastExit(messages ?? []) + 1
  const reminderType: 'full' | 'sparse' =
    attachmentCount %
      AUTO_MODE_ATTACHMENT_CONFIG.FULL_REMINDER_EVERY_N_ATTACHMENTS ===
    1
      ? 'full'
      : 'sparse'

  return [{ type: 'auto_mode', reminderType }]
}

/**
 * Returns an auto_mode_exit attachment if we just exited auto mode.
 * This is a one-time notification to tell the model it's no longer in auto mode.
 */
export async function getAutoModeExitAttachment(
  messages: Message[] | undefined,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  if (!needsAutoModeExitAttachment()) {
    return []
  }

  const appState = toolUseContext.getAppState()
  // Suppress when auto is still active — covers both mode==='auto' and
  // plan-with-auto-active (where mode==='plan' but classifier runs).
  if (
    appState.toolPermissionContext.mode === 'auto' ||
    autoModeStateNs.isAutoModeActive()
  ) {
    setNeedsAutoModeExitAttachment(false)
    return []
  }

  setNeedsAutoModeExitAttachment(false)

  // Stateless-scan gate: announce the exit only when the transcript actually
  // carries an auto_mode announcement the model saw. Tab-cycling through
  // auto mode without a request in between sets the transition flag but
  // never emits the enter attachment — announcing that exit would tell the
  // model it left an auto mode it never entered.
  if (countAutoModeAttachmentsSinceLastExit(messages ?? []) === 0) {
    return []
  }

  return [{ type: 'auto_mode_exit' }]
}

/**
 * Detects when the local date has changed since the last turn (user coding
 * past midnight) and emits an attachment to notify the model.
 *
 * The date_change attachment is appended at the tail of the conversation,
 * so the model learns the new date without mutating the cached prefix. The
 * head-of-request context rows (user context, session guidance) intentionally
 * keep the stale date — clearing that cache would regenerate the prefix
 * and turn the entire conversation into cache_creation on the next turn
 * (~920K effective tokens per midnight crossing per overnight session).
 *
 * Exported for testing — regression guard for the cache-clear removal.
 */
export function getDateChangeAttachments(
  messages: Message[] | undefined,
): Attachment[] {
  const currentDate = getLocalISODate()
  let lastDate = getLastEmittedDate()

  if (lastDate === null && messages !== undefined) {
    // Fresh process (--resume, --continue): the persisted date_change rows are
    // replayed to the model, so baseline off the newest one instead of today.
    // Silently baselining on today would swallow a real crossing that
    // happened while the process was down.
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.type === 'attachment' && m.attachment.type === 'date_change') {
        lastDate = m.attachment.newDate
        break
      }
    }
  }

  if (lastDate === null) {
    // First turn — just record, no attachment needed
    setLastEmittedDate(currentDate)
    return []
  }

  if (currentDate === lastDate) {
    return []
  }

  setLastEmittedDate(currentDate)

  // Assistant mode: flush yesterday's transcript to the per-day file so
  // the /dream skill (1–5am local) finds it even if no compaction fires
  // today. Fire-and-forget; writeSessionTranscriptSegment buckets by
  // message timestamp so a multi-day gap flushes each day correctly.
  if (getAssistantActive() && messages !== undefined) {
    flushOnDateChange(messages, currentDate)
  }

  return [{ type: 'date_change', newDate: currentDate }]
}

function getUltrathinkEffortAttachment(input: string | null): Attachment[] {
  if (!isUltrathinkEnabled() || !input || !hasUltrathinkKeyword(input)) {
    return []
  }
  return [{ type: 'ultrathink_effort', level: 'high' }]
}

type CatalogDeltas = {
  /** Lazily-exposed built-ins deferred to the catalog. */
  deferred: Attachment[]
  /** MCP servers deferred to the catalog. */
  mcp: Attachment[]
}

/**
 * A server row in an mcp_tools_delta announce. `catalog` says which catalog
 * directory holds the declarations file; it is absent on rows written by
 * pre-split harnesses, and renderers default those to the user dir.
 */
export type CatalogAnnouncementServer = CatalogServerSnapshot & {
  catalog?: 'user' | 'project'
}

// Diff the rendered tool catalog against the last snapshot announced in
// this transcript (stateless-scan pattern, like mcp_instructions_delta).
// One scan feeds both carriers: mcp_tools_delta announces MCP servers
// (which come and go mid-session), deferred_tools_delta announces the
// lazily-exposed built-ins (which only move with settings). A scan that
// finds nothing diffs against nothing, so the first announce is the full
// catalog — at session start, after /compact ate prior announcements, or in
// a subagent whose transcript has none. An empty catalog diffs to nothing
// and announces nothing, so the full announce costs no noise.
async function computeToolCatalogDeltas(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
  opts?: CatalogWriteOpts,
): Promise<CatalogDeltas> {
  // Kill switch: MCP schemas ride the request again; no catalog to announce.
  if (mcpToolCatalogDisabled()) return { deferred: [], mcp: [] }
  const lazyNames = new Set(getSettings_DEPRECATED()?.lazyTools ?? [])
  const allTools = toolUseContext.options.tools
  const mcpTools = allTools.filter(
    tool => tool.isMcp && tool.mcpInfo && !isToolExposedToModel(tool),
  )
  const lazyBuiltInTools = allTools.filter(
    tool => !tool.isMcp && lazyNames.has(tool.name),
  )
  const serverDescriptions = new Map<string, string>()
  for (const c of toolUseContext.options.mcpClients) {
    if (c.type === 'connected' && c.instructions) {
      serverDescriptions.set(c.name, c.instructions)
    }
  }

  // Project-scope servers render into a project-keyed catalog so concurrent
  // sessions in different projects never fight over one file set; the
  // user-level catalog holds everything else plus the built-ins.
  const partition = partitionToolsByCatalogDir(
    mcpTools,
    toolUseContext.options.mcpClients,
  )
  const known = knownServersByCatalogDir(toolUseContext.options.mcpClients)

  let userManifest: CatalogManifest
  let projectManifest: CatalogManifest | null = null
  try {
    userManifest = (
      await writeToolCatalog({
        mcpTools: partition.user,
        lazyBuiltInTools,
        serverDescriptions: subsetDescriptions(
          serverDescriptions,
          partition.user,
        ),
        catalogDir: opts?.catalogDir,
        statePath: opts?.statePath,
        knownServers: known.user,
        claimedElsewhere: known.project,
      })
    ).manifest
    if (partition.projectDirActive) {
      projectManifest = (
        await writeToolCatalog({
          mcpTools: partition.project,
          // Built-ins live in the user-level catalog only.
          lazyBuiltInTools: [],
          serverDescriptions: subsetDescriptions(
            serverDescriptions,
            partition.project,
          ),
          catalogDir: opts?.projectCatalogDir ?? projectCatalogDir(),
          statePath: opts?.projectStatePath ?? projectCatalogStatePath(),
          knownServers: known.project,
          claimedElsewhere: known.user,
        })
      ).manifest
    }
  } catch {
    return { deferred: [], mcp: [] }
  }

  // Announce only servers this session can actually call: the runtime
  // resolves mcp/<server> from the live pool, so a server whose file the
  // union keeps but whose connection is absent would fail dispatch.
  const poolServers = new Set(
    mcpTools
      .map(tool => tool.mcpInfo?.serverName)
      .filter((n): n is string => n !== undefined),
  )
  // A server can appear in both manifests while a stale pre-split copy is
  // still carried forward at the user level. Project scope is that
  // server's authoritative home, so the project render wins the name;
  // without this, the diff below would compare the two copies against a
  // single by-name prev entry and flag the server as changed every turn.
  const byName = new Map<
    string,
    CatalogAnnouncementServer & { description?: string }
  >()
  for (const s of userManifest.servers) {
    byName.set(s.name, { ...s, catalog: 'user' as const })
  }
  for (const s of projectManifest?.servers ?? []) {
    byName.set(s.name, { ...s, catalog: 'project' as const })
  }
  const servers = [...byName.values()]
    .filter(s => poolServers.has(s.name))
    .map(({ description: _description, ...snap }) => snap)
  const generation = Math.max(
    userManifest.generation,
    projectManifest?.generation ?? 0,
  )

  // Last row wins, per carrier baseline. Rows from the brief unified-carrier
  // era (deferred_tools_delta rows carrying `servers`) serve both baselines;
  // ToolSearch-era rows carry neither snapshot and are skipped.
  let lastServers: CatalogServerSnapshot[] | null = null
  let lastBuiltins: string[] | null = null
  for (const msg of messages ?? []) {
    if (msg.type !== 'attachment') continue
    const a = msg.attachment
    if (a.type === 'mcp_tools_delta') {
      lastServers = a.servers
    } else if (a.type === 'deferred_tools_delta') {
      if ('servers' in a) {
        lastServers = (a as { servers: CatalogServerSnapshot[] }).servers
      }
      if ('builtins' in a) lastBuiltins = a.builtins
    }
  }
  const prevServers = new Map((lastServers ?? []).map(s => [s.name, s]))
  const prevBuiltins = new Set(lastBuiltins ?? [])
  const addedNames: string[] = []
  const changedNames: string[] = []
  for (const s of servers) {
    const prev = prevServers.get(s.name)
    if (prev === undefined) {
      addedNames.push(s.name)
    } else if (prev.hash !== s.hash || prev.toolCount !== s.toolCount) {
      changedNames.push(s.name)
    }
  }
  const removedNames = [...prevServers.keys()].filter(
    name => !servers.some(s => s.name === name),
  )
  const builtinsAdded = userManifest.builtins.filter(n => !prevBuiltins.has(n))
  const builtinsRemoved = [...prevBuiltins].filter(
    n => !userManifest.builtins.includes(n),
  )

  addedNames.sort()
  changedNames.sort()
  removedNames.sort()
  const mcp: Attachment[] =
    addedNames.length === 0 &&
    changedNames.length === 0 &&
    removedNames.length === 0
      ? []
      : [
          {
            type: 'mcp_tools_delta',
            generation,
            servers,
            addedNames,
            changedNames,
            removedNames,
          },
        ]
  const deferred: Attachment[] =
    builtinsAdded.length === 0 && builtinsRemoved.length === 0
      ? []
      : [
          {
            type: 'deferred_tools_delta',
            generation,
            builtins: userManifest.builtins,
            builtinsAdded,
            builtinsRemoved,
          },
        ]
  return { deferred, mcp }
}

/** Catalog directory overrides for the delta pipeline (tests; production
 * always uses the derived user/project paths). */
type CatalogWriteOpts = {
  /** Test override for the user-level catalog dir. */
  catalogDir?: string
  /** Test override for the user-level state file. */
  statePath?: string
  /** Test override for the project catalog dir. */
  projectCatalogDir?: string
  /** Test override for the project state file. */
  projectStatePath?: string
}

/** Catalog announce for the deferred built-ins only. Standalone entry point
 * for the compact re-announce and the subagent turn-0 seed; the per-turn
 * pipeline writes the catalog once for both carriers. */
export async function getDeferredToolsDeltaAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
  opts?: CatalogWriteOpts,
): Promise<Attachment[]> {
  return (await computeToolCatalogDeltas(toolUseContext, messages, opts))
    .deferred
}

/** Catalog announce for the deferred MCP servers only. Same single-write
 * caveat as getDeferredToolsDeltaAttachment. */
export async function getMcpToolsDeltaAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
  opts?: CatalogWriteOpts,
): Promise<Attachment[]> {
  return (await computeToolCatalogDeltas(toolUseContext, messages, opts)).mcp
}

/**
 * Guidance conditional on which tools are enabled. Lives here, not in the
 * system prompt, so the cached system block stays byte-stable for the
 * session. Stateless-scan pattern with wholesale replacement: the scan keeps
 * the LAST announcement in this transcript; a text difference means tool
 * availability changed between turns, and the new full block replaces the
 * old. A turn with no applicable bullets announces nothing and leaves prior
 * guidance standing.
 */
export function getSessionGuidanceAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  // Main thread only: every bullet is gated on tools excluded from subagent
  // pools (AskUserQuestion, Agent, VerifyPlanExecution) or on prompting the
  // human (`!` hint, gated on the process-wide interactive flag), which only
  // the main thread can do.
  if (toolUseContext.agentId) return []
  const enabledTools = new Set(
    toolUseContext.options.tools.map(tool => tool.name),
  )
  const hasAskUserQuestionTool = enabledTools.has(ASK_USER_QUESTION_TOOL_NAME)
  const hasAgentTool = enabledTools.has(AGENT_TOOL_NAME)
  const hasPlanVerifier = enabledTools.has(VERIFY_PLAN_EXECUTION_TOOL_NAME)
  const verificationGuidance = feature('VERIFY_PLAN')
    ? (hasAgentTool || hasPlanVerifier) &&
      (getInitialSettings()?.verificationNudge ?? true)
      ? hasPlanVerifier
        ? `For implementation from an approved plan, use ${VERIFY_PLAN_EXECUTION_TOOL_NAME} as the independent final verifier. It satisfies this verification requirement, so do not also start a separate verification agent for the same plan.${hasAgentTool ? ` For other non-trivial implementation on your turn, independent verification must happen before you report completion. Non-trivial means: 3+ file edits, backend/API changes, or infrastructure changes. Use the ${AGENT_TOOL_NAME} tool with subagent_type="${VERIFICATION_AGENT_TYPE}". On FAIL, fix and resume the verifier until it passes. On PASS, check 2-3 commands from its report. On PARTIAL, report what was and was not verified.` : ''}`
        : `When non-trivial implementation happens on your turn, independent verification must happen before you report completion. Non-trivial means: 3+ file edits, backend/API changes, or infrastructure changes. Use the ${AGENT_TOOL_NAME} tool with subagent_type="${VERIFICATION_AGENT_TYPE}". On FAIL, fix and resume the verifier until it passes. On PASS, check 2-3 commands from its report. On PARTIAL, report what was and was not verified.`
      : null
    : null

  const items = [
    hasAskUserQuestionTool
      ? `If you do not understand why the user denied a tool call, use the ${ASK_USER_QUESTION_TOOL_NAME} to ask them.`
      : null,
    getIsNonInteractiveSession()
      ? null
      : `If you need the user to run a shell command themselves (for example, an interactive login like \`gcloud auth login\`), suggest they type \`! <command>\` in the prompt — the \`!\` prefix runs the command in this session so its output lands directly in the conversation.`,

    verificationGuidance,
  ].filter(item => item !== null)

  if (items.length === 0) return []
  const text = ['# Session-specific guidance', ...prependBullets(items)].join(
    '\n',
  )

  if (lastAnnouncementText(messages, 'session_guidance') === text) return []
  return [{ type: 'session_guidance', text }]
}

/**
 * Subagent run-mechanics carrier: how the strict end_turn model, owned
 * background tasks and parent messaging work — the pieces a worker cannot
 * infer from its tool list, and which live agents have already missed (a
 * port agent started a build, said "I'll wait for the build to complete"
 * and called FinishRun, killing the build). Shares the session_guidance
 * attachment type with the main-thread getter: the two never coexist in one
 * transcript (this one is agentId-gated, that one main-thread-gated), and
 * a fork inheriting the parent's main-thread guidance triggers the
 * wholesale-replacement announce, which is exactly right — the fork runs
 * with subagent mechanics. Stateless-scan carrier: no prior announcement
 * (turn-0 seed, post-compaction re-arm) means full announce, an identical
 * announcement means silence, a different one means replacement.
 */
export function getSubagentGuidanceAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  if (!toolUseContext.agentId) return []
  const pool = toolUseContext.options.tools
  const hasBash = pool.some(tool => tool.name === BASH_TOOL_NAME)
  const hasSendMessage = pool.some(tool => tool.name === SEND_MESSAGE_TOOL_NAME)
  const items = [
    `Your run ends when you end your message with no tool calls and no running background tasks you own — your final text is delivered to the caller as your result. While you own running background tasks, such an end parks the run until they signal.`,
    hasBash
      ? `Background tasks you own (Bash with run_in_background, Monitor) deliver their completion notifications to you while your run stays open. To wait out a long task, start it and end your message with no tool calls (not ${FINISH_RUN_TOOL_NAME}) — your run parks and wakes when the task signals.`
      : null,
    hasBash
      ? `Never wait on a background task by sleeping, no-op commands (echo, true, sleep), or polling its output file — every tool call starts a new round immediately and burns turns. Start it, end your message with no tool calls, and the task's completion notification wakes you; to watch for a condition, start a Monitor instead of polling.`
      : null,
    hasBash
      ? `${FINISH_RUN_TOOL_NAME} ends your run immediately and kills every background task you still own — use it only to abandon them, not to finish. With one running, a first ${FINISH_RUN_TOOL_NAME} is gated with a reminder; a second consecutive one ends the run and abandons the tasks.`
      : null,
    hasSendMessage
      ? `If you need your parent's input — a decision, an approval, missing instructions — call ${SEND_MESSAGE_TOOL_NAME} with to "parent": your run stays open, the message reaches your parent, and the reply arrives as a message to you. Do not end your run just to ask a question.`
      : null,
  ].filter(item => item !== null)

  const text = ['# Subagent run mechanics', ...prependBullets(items)].join('\n')

  if (lastAnnouncementText(messages, 'session_guidance') === text) return []
  return [{ type: 'session_guidance', text }]
}

/**
 * Commit/PR conventions carrier (format, multi-line message syntax,
 * attribution footer). Rides its own attachment, not the user-context
 * `system` domain: the attribution footer names the current model, so the
 * bytes are session-scoped, and both the subagent turn-0 seed and the
 * compaction re-announce follow this carrier's stateless-scan pattern.
 * Wholesale replacement like session_guidance: no prior announcement
 * (session start, post-compaction, subagent transcript) means full
 * announce; a text difference (attribution or model change) replaces the
 * block. Not main-thread-only — subagents commit too. The multi-line syntax
 * follows the shell tools actually in the pool: bash HEREDOC preferred,
 * PowerShell here-string when the worker has no Bash tool (pwsh here-string
 * how-to rides the PowerShell tool description regardless). The
 * includeGitInstructions setting empties the block via
 * getCommitAndPRInstructions itself.
 */
export function getGitInstructionsAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  const pool = toolUseContext.options.tools
  const syntax = pool.some(t => toolMatchesName(t, BASH_TOOL_NAME))
    ? BASH_MULTILINE_SYNTAX
    : pool.some(t => toolMatchesName(t, POWERSHELL_TOOL_NAME))
      ? POWERSHELL_MULTILINE_SYNTAX
      : null
  if (syntax === null) return []
  const text = getCommitAndPRInstructions(syntax)
  if (text === '') return []
  if (lastAnnouncementText(messages, 'git_instructions') === text) return []
  return [{ type: 'git_instructions', text }]
}

/**
 * The text of the LAST `type` announcement in the transcript, or null when
 * there is none — the baseline every wholesale-replacement carrier diffs
 * against. No baseline means full announce (session start, post-compaction).
 */
function lastAnnouncementText(
  messages: Message[] | undefined,
  type:
    | 'session_guidance'
    | 'assistant_mode'
    | 'coordinator_mode'
    | 'git_instructions'
    | 'critical_system_reminder',
): string | null {
  let lastText: string | null = null
  for (const msg of messages ?? []) {
    if (msg.type !== 'attachment') continue
    if (msg.attachment.type !== type) continue
    lastText =
      type === 'critical_system_reminder'
        ? (msg.attachment as { content: string }).content
        : (msg.attachment as { text: string }).text
  }
  return lastText
}

/**
 * Assistant-mode guidance (autonomy policy, brief reply rules, daily-log
 * memory policy) carried as a message instead of a system-prompt
 * branch, so the cached system block stays identical across modes. Same
 * wholesale-replacement scan as session_guidance: no prior announcement
 * (session start, post-compaction) re-arms the full block. Main thread only —
 * subagents get their scoped task. A brief-only session
 * (user opted into /brief without assistant mode) gets just the reply rules.
 */
export function getAssistantModeAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  if (toolUseContext.agentId) return []
  const assistantActive = getAssistantActive()
  if (!assistantActive && !isBriefEnabled()) return []
  const text = buildAssistantModeBlock(assistantActive)
  if (text === null) return []

  if (lastAnnouncementText(messages, 'assistant_mode') === text) return []
  return [{ type: 'assistant_mode', text }]
}

/**
 * Coordinator-mode delegation guidance (see coordinatorMode.ts). Same
 * wholesale-replacement scan as assistant_mode, main-thread only. Rendered
 * fresh each turn from live inputs (connected MCP servers, scratchpad state);
 * the carrier replays byte-identically while those don't move.
 */
export function getCoordinatorModeAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  if (toolUseContext.agentId) return []
  if (!isCoordinatorMode()) return []
  const text = buildCoordinatorModeBlock({
    mcpServerNames: toolUseContext.options.mcpClients.map(c => c.name),
    scratchpadDir: isScratchpadEnabled() ? getScratchpadDir() : undefined,
  })
  if (lastAnnouncementText(messages, 'coordinator_mode') === text) return []
  return [{ type: 'coordinator_mode', text }]
}

/**
 * Stat keys of the assistant context files already surfaced: steady state
 * costs one stat per file and no read; a changed file (mtime/size) re-reads
 * and re-announces.
 */
const assistantContextFileStats = new Map<string, string>()

/**
 * The assistant's own surface files — the distilled memory index
 * (MEMORY.md) and today's daily log — surfaced as ordinary
 * file attachments so they are path-addressable in context like @-mentioned
 * files. Main-thread + assistant-only, same gate as the assistant_mode
 * carrier; missing files are skipped (the daily log appears on first write).
 *
 * Re-send rule per file: stat changed, OR the prior announcement is gone
 * from the transcript (compaction, /clear) — the latter mirrors
 * lastAnnouncementText, the former the stat-keyed caches.
 */
export async function getAssistantContextFileAttachments(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Promise<Attachment[]> {
  if (toolUseContext.agentId) return []
  if (!getAssistantActive()) return []

  const paths: string[] = []
  if (isAutoMemoryEnabled()) {
    paths.push(getAutoMemEntrypoint(), getAssistantDailyLogPath())
  }

  const filenamesInContext = new Set<string>()
  for (const msg of messages ?? []) {
    if (
      msg.type === 'attachment' &&
      (msg.attachment.type === 'file' ||
        msg.attachment.type === 'already_read_file')
    ) {
      filenamesInContext.add((msg.attachment as FileAttachment).filename)
    }
  }

  const out: Attachment[] = []
  for (const path of paths) {
    let statKey: string
    try {
      const s = await stat(path)
      statKey = `${s.mtimeMs}:${s.size}`
    } catch {
      // Not there (yet) — drop the cache entry so a later creation re-arms.
      assistantContextFileStats.delete(path)
      continue
    }
    if (
      assistantContextFileStats.get(path) === statKey &&
      filenamesInContext.has(path)
    ) {
      continue
    }
    const attachment = await generateFileAttachment(
      path,
      toolUseContext,
      'tengu_assistant_context_file_read',
      'tengu_assistant_context_file_error',
      'at-mention',
    )
    if (attachment) {
      assistantContextFileStats.set(path, statKey)
      out.push(attachment)
    }
  }
  return out
}

/**
 * Diff the current filtered agent pool against what's already been announced
 * in this conversation (reconstructed from prior agent_listing_delta
 * attachments). Returns [] if nothing changed or the gate is off.
 *
 * The agent list was embedded in AgentTool's description, causing ~10.2% of
 * fleet cache_creation: MCP async connect, /reload-plugins, or
 * permission-mode change → description changes → full tool-schema cache bust.
 * Moving the list here keeps the tool description static.
 *
 * Exported for compact.ts — re-announces the full set after compaction eats
 * prior deltas.
 */
export function getAgentListingDeltaAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  if (!shouldInjectAgentListInMessages()) return []

  // Skip if AgentTool isn't in the pool — the listing would be unactionable.
  if (
    !toolUseContext.options.tools.some(t => toolMatchesName(t, AGENT_TOOL_NAME))
  ) {
    return []
  }

  const { activeAgents, allowedAgentTypes } =
    toolUseContext.options.agentDefinitions

  // Mirror AgentTool.prompt()'s filtering: MCP requirements → deny rules →
  // allowedAgentTypes restriction. Keep this in sync with AgentTool.tsx.
  const mcpServers = new Set<string>()
  for (const tool of toolUseContext.options.tools) {
    const info = mcpInfoFromString(tool.name)
    if (info) mcpServers.add(info.serverName)
  }
  const permissionContext = toolUseContext.getAppState().toolPermissionContext
  let filtered = filterDeniedAgents(
    filterAgentsByMcpRequirements(activeAgents, [...mcpServers]),
    permissionContext,
    AGENT_TOOL_NAME,
  )
  if (allowedAgentTypes) {
    filtered = filtered.filter(a => allowedAgentTypes.includes(a.agentType))
  }

  // Reconstruct announced set from prior deltas in the transcript.
  const announced = new Set<string>()
  for (const msg of messages ?? []) {
    if (msg.type !== 'attachment') continue
    if (msg.attachment.type !== 'agent_listing_delta') continue
    for (const t of msg.attachment.addedTypes) announced.add(t)
    for (const t of msg.attachment.removedTypes) announced.delete(t)
  }

  const currentTypes = new Set(filtered.map(a => a.agentType))
  const added = filtered.filter(a => !announced.has(a.agentType))
  const removed: string[] = []
  for (const t of announced) {
    if (!currentTypes.has(t)) removed.push(t)
  }

  if (added.length === 0 && removed.length === 0) return []

  // Sort for deterministic output — agent load order is nondeterministic
  // (plugin load races, MCP async connect).
  added.sort((a, b) => a.agentType.localeCompare(b.agentType))
  removed.sort()

  return [
    {
      type: 'agent_listing_delta',
      addedTypes: added.map(a => a.agentType),
      addedLines: added.map(formatAgentLine),
      removedTypes: removed,
      isInitial: announced.size === 0,
    },
  ]
}

/**
 * User-context attachment domains. One snapshot/delta pair per domain, so a
 * change in one domain never re-sends another's bytes. Order is the prepend
 * order in the request's leading context message.
 * `system` owns the getSystemContext() keys; `env` owns the env block;
 * `memories` owns everything else (CLAUDE.md/memory file paths).
 */
export type UserContextDomain = 'memories' | 'system' | 'env'

// Ownership is decided by key name alone (no domain tag needed), so a
// pre-domain merged snapshot from an old transcript decomposes cleanly.
function userContextKeyOwnedBy(
  domain: UserContextDomain,
  key: string,
): boolean {
  if (key === 'env') return domain === 'env'
  if (SYSTEM_CONTEXT_KEYS.has(key)) return domain === 'system'
  return domain === 'memories'
}

export type UserContextSnapshotView = {
  renderedContent: string
  entries: Array<{ key: string; value: string }>
  /** undefined on a pre-domain merged snapshot. */
  domain: UserContextDomain | undefined
}

export type UserContextScan = {
  /**
   * The last snapshot covering the domain. An untagged merged snapshot from
   * an old transcript covers all three domains so resume never re-baselines;
   * a domain-tagged snapshot found later in the transcript replaces it.
   */
  snapshotFor(domain: UserContextDomain): UserContextSnapshotView | null
  /** Latest announced value per key, across all snapshots and deltas. */
  announced: Map<string, string>
}

/** One transcript pass serves every domain's snapshot and diff lookups. */
export function scanUserContextAttachments(
  messages: readonly Message[],
): UserContextScan {
  const covering: Partial<Record<UserContextDomain, UserContextSnapshotView>> =
    {}
  const announced = new Map<string, string>()
  for (const msg of messages) {
    if (msg.type !== 'attachment') continue
    const attachment = msg.attachment
    if (attachment.type === 'user_context_snapshot') {
      const view: UserContextSnapshotView = {
        renderedContent: attachment.renderedContent,
        entries: attachment.entries,
        domain: attachment.domain,
      }
      for (const { key, value } of attachment.entries) {
        announced.set(key, value)
      }
      if (attachment.domain === undefined) {
        covering.memories = view
        covering.system = view
        covering.env = view
      } else {
        covering[attachment.domain] = view
      }
    } else if (attachment.type === 'user_context_delta') {
      for (const { key, value } of attachment.replacements) {
        announced.set(key, value)
      }
      for (const key of attachment.removals) {
        announced.delete(key)
      }
    }
  }
  return {
    snapshotFor: domain => covering[domain] ?? null,
    announced,
  }
}

/**
 * Convert a context object to ordered entries array.
 * currentDate is excluded because date_change handles it.
 */
export function contextToOrderedEntries(context: {
  [k: string]: string
}): Array<{ key: string; value: string }> {
  return Object.entries(context)
    .filter(([key]) => key !== 'currentDate')
    .map(([key, value]) => ({ key, value }))
}

/**
 * Compute one domain's user_context_delta from a scan: replacements are fresh
 * entries whose value differs from the last announced one; removals are keys
 * this domain owns that are announced but no longer present. The ownership
 * filter keeps other domains' keys from falsely announcing as removals.
 */
export function getUserContextDeltaAttachment(
  scan: UserContextScan,
  freshEntries: Array<{ key: string; value: string }>,
  domain: UserContextDomain,
): Attachment[] {
  const replacements = freshEntries.filter(
    ({ key, value }) => scan.announced.get(key) !== value,
  )
  const freshKeys = new Set(freshEntries.map(entry => entry.key))
  const removals: string[] = []
  for (const key of scan.announced.keys()) {
    if (!freshKeys.has(key) && userContextKeyOwnedBy(domain, key)) {
      removals.push(key)
    }
  }
  if (replacements.length === 0 && removals.length === 0) {
    return []
  }
  return [{ type: 'user_context_delta', domain, replacements, removals }]
}

// The only carrier of server instructions (no system-prompt fallback exists).
export function getMcpInstructionsDeltaAttachment(
  mcpClients: MCPServerConnection[],
  tools: Tools,
  messages: Message[] | undefined,
): Attachment[] {
  // Scope to servers whose tools this thread actually has, mirroring the
  // exposure scoping the removed system-prompt section had. A server that
  // loses its tools reads as disconnected: its instructions stop applying.
  const exposedServers = new Set(
    tools.flatMap(tool => (tool.mcpInfo ? [tool.mcpInfo.serverName] : [])),
  )
  const scopedClients = mcpClients.filter(
    client => client.type !== 'connected' || exposedServers.has(client.name),
  )
  const delta = getMcpInstructionsDelta(scopedClients, messages ?? [])
  if (!delta) return []
  return [{ type: 'mcp_instructions_delta', ...delta }]
}

export function getCriticalSystemReminderAttachment(
  toolUseContext: ToolUseContext,
  messages: Message[] | undefined,
): Attachment[] {
  const reminder = toolUseContext.criticalSystemReminder_EXPERIMENTAL
  if (!reminder) {
    return []
  }
  // Stateless-scan dedupe: the reminder is fixed text, and announced
  // attachments stay in the conversation — re-attach only when the
  // transcript doesn't already carry the identical content (compaction
  // drops it and re-arms the announce).
  if (lastAnnouncementText(messages, 'critical_system_reminder') === reminder) {
    return []
  }
  return [{ type: 'critical_system_reminder', content: reminder }]
}

async function getSelectedLinesFromIDE(
  ideSelection: IDESelection | null,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const ideName = getConnectedIdeName(toolUseContext.options.mcpClients)
  if (
    !ideName ||
    ideSelection?.lineStart === undefined ||
    !ideSelection.text ||
    !ideSelection.filePath
  ) {
    return []
  }

  const appState = toolUseContext.getAppState()
  if (isFileReadDenied(ideSelection.filePath, appState.toolPermissionContext)) {
    return []
  }

  return [
    {
      type: 'selected_lines_in_ide',
      ideName,
      lineStart: ideSelection.lineStart,
      lineEnd: ideSelection.lineStart + ideSelection.lineCount - 1,
      filename: ideSelection.filePath,
      content: ideSelection.text,
      displayPath: relative(getCwd(), ideSelection.filePath),
    },
  ]
}

/**
 * Computes the directories to process for nested memory file loading.
 * Returns two lists:
 * - nestedDirs: Directories between CWD and targetPath (processed for CLAUDE.md + all rules)
 * - cwdLevelDirs: Directories from root to CWD (processed for conditional rules only)
 *
 * @param targetPath The target file path
 * @param originalCwd The original current working directory
 * @returns Object with nestedDirs and cwdLevelDirs arrays, both ordered from parent to child
 */
export function getDirectoriesToProcess(
  targetPath: string,
  originalCwd: string,
): { nestedDirs: string[]; cwdLevelDirs: string[] } {
  // Build list of directories from original CWD to targetPath's directory
  const targetDir = dirname(resolve(targetPath))
  const nestedDirs: string[] = []
  let currentDir = targetDir

  // Walk up from target directory to original CWD
  while (currentDir !== originalCwd && currentDir !== parse(currentDir).root) {
    if (currentDir.startsWith(originalCwd)) {
      nestedDirs.push(currentDir)
    }
    currentDir = dirname(currentDir)
  }

  // Reverse to get order from CWD down to target
  nestedDirs.reverse()

  // Build list of directories from root to CWD (for conditional rules only)
  const cwdLevelDirs: string[] = []
  currentDir = originalCwd

  while (currentDir !== parse(currentDir).root) {
    cwdLevelDirs.push(currentDir)
    currentDir = dirname(currentDir)
  }

  // Reverse to get order from root to CWD
  cwdLevelDirs.reverse()

  return { nestedDirs, cwdLevelDirs }
}

/**
 * Converts memory files to attachments, filtering out already-loaded files.
 *
 * @param memoryFiles The memory files to convert
 * @param toolUseContext The tool use context (for tracking loaded files)
 * @returns Array of nested memory attachments
 */
function isInstructionsMemoryType(
  type: MemoryFileInfo['type'],
): type is InstructionsMemoryType {
  return type === 'User' || type === 'Project' || type === 'Local'
}

/** Exported for testing — regression guard for LRU-eviction re-injection. */
export function memoryFilesToAttachments(
  memoryFiles: MemoryFileInfo[],
  toolUseContext: ToolUseContext,
  triggerFilePath?: string,
): Attachment[] {
  const attachments: Attachment[] = []
  const shouldFireHook = hasInstructionsLoadedHook()

  for (const memoryFile of memoryFiles) {
    // Dedup: loadedNestedMemoryPaths is a non-evicting Set; readFileState
    // is a 100-entry LRU that drops entries in busy sessions, so relying
    // on it alone re-injects the same CLAUDE.md on every eviction cycle.
    if (toolUseContext.loadedNestedMemoryPaths?.has(memoryFile.path)) {
      continue
    }
    if (!toolUseContext.readFileState.has(memoryFile.path)) {
      attachments.push({
        type: 'nested_memory',
        path: memoryFile.path,
        content: memoryFile,
        displayPath: relative(getCwd(), memoryFile.path),
      })
      toolUseContext.loadedNestedMemoryPaths?.add(memoryFile.path)

      // Mark as loaded in readFileState — this provides cross-function and
      // cross-turn dedup via the .has() check above.
      //
      // When the injected content doesn't match disk (stripped HTML comments,
      // stripped frontmatter, truncated MEMORY.md), cache the RAW disk bytes
      // with `isPartialView: true`. Edit/Write see the flag and require a real
      // Read first; getChangedFiles sees real content + undefined offset/limit
      // so mid-session change detection still works.
      toolUseContext.readFileState.set(memoryFile.path, {
        content: memoryFile.contentDiffersFromDisk
          ? (memoryFile.rawContent ?? memoryFile.content)
          : memoryFile.content,
        timestamp: Date.now(),
        offset: undefined,
        limit: undefined,
        isPartialView: memoryFile.contentDiffersFromDisk,
      })

      // Fire InstructionsLoaded hook for audit/observability (fire-and-forget)
      if (shouldFireHook && isInstructionsMemoryType(memoryFile.type)) {
        const loadReason = memoryFile.globs
          ? 'path_glob_match'
          : memoryFile.parent
            ? 'include'
            : 'nested_traversal'
        void executeInstructionsLoadedHooks(
          memoryFile.path,
          memoryFile.type,
          loadReason,
          {
            globs: memoryFile.globs,
            triggerFilePath,
            parentFilePath: memoryFile.parent,
          },
        )
      }
    }
  }

  return attachments
}

/**
 * Loads nested memory files for a given file path and returns them as attachments.
 * This function performs directory traversal to find CLAUDE.md files and conditional rules
 * that apply to the target file path.
 *
 * Processing order (must be preserved):
 * 1. User conditional rules matching targetPath
 * 2. Nested directories (CWD → target): CLAUDE.md + unconditional + conditional rules
 * 3. CWD-level directories (root → CWD): conditional rules only
 *
 * @param filePath The file path to get nested memory files for
 * @param toolUseContext The tool use context
 * @param appState The app state containing tool permission context
 * @returns Array of nested memory attachments
 */
async function getNestedMemoryAttachmentsForFile(
  filePath: string,
  toolUseContext: ToolUseContext,
  appState: { toolPermissionContext: ToolPermissionContext },
): Promise<Attachment[]> {
  const attachments: Attachment[] = []

  try {
    // Early return if path is not in allowed working path
    if (!pathInAllowedWorkingPath(filePath, appState.toolPermissionContext)) {
      return attachments
    }

    const processedPaths = new Set<string>()
    const originalCwd = getOriginalCwd()

    // Phase 1: Process User conditional rules
    const userRules = await getUserConditionalRules(filePath, processedPaths)
    attachments.push(
      ...memoryFilesToAttachments(userRules, toolUseContext, filePath),
    )

    // Phase 2: Get directories to process
    const { nestedDirs, cwdLevelDirs } = getDirectoriesToProcess(
      filePath,
      originalCwd,
    )

    // Phase 3: Process nested directories (CWD → target)
    // Each directory gets: CLAUDE.md + unconditional rules + conditional rules
    for (const dir of nestedDirs) {
      const memoryFiles = await getMemoryFilesForNestedDirectory(
        dir,
        filePath,
        processedPaths,
      )
      attachments.push(
        ...memoryFilesToAttachments(memoryFiles, toolUseContext, filePath),
      )
    }

    // Phase 4: Process CWD-level directories (root → CWD)
    // Only conditional rules (unconditional rules are already loaded eagerly)
    for (const dir of cwdLevelDirs) {
      const conditionalRules = await getConditionalRulesForCwdLevelDirectory(
        dir,
        filePath,
        processedPaths,
      )
      attachments.push(
        ...memoryFilesToAttachments(conditionalRules, toolUseContext, filePath),
      )
    }
  } catch (error) {
    logError(error)
  }

  return attachments
}

async function getOpenedFileFromIDE(
  ideSelection: IDESelection | null,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  if (!ideSelection?.filePath || ideSelection.text) {
    return []
  }

  const appState = toolUseContext.getAppState()
  if (isFileReadDenied(ideSelection.filePath, appState.toolPermissionContext)) {
    return []
  }

  // Get nested memory files
  const nestedMemoryAttachments = await getNestedMemoryAttachmentsForFile(
    ideSelection.filePath,
    toolUseContext,
    appState,
  )

  // Return nested memory attachments followed by the opened file attachment
  return [
    ...nestedMemoryAttachments,
    {
      type: 'opened_file_in_ide',
      filename: ideSelection.filePath,
    },
  ]
}

async function processAtMentionedFiles(
  input: string,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const files = extractAtMentionedFiles(input)
  if (files.length === 0) return []

  const appState = toolUseContext.getAppState()
  const results = await Promise.all(
    files.map(async file => {
      try {
        const { filename, lineStart, lineEnd } = parseAtMentionedFileLines(file)
        const absoluteFilename = expandPath(filename)

        if (
          isFileReadDenied(absoluteFilename, appState.toolPermissionContext)
        ) {
          return null
        }

        // Check if it's a directory
        try {
          const stats = await stat(absoluteFilename)
          if (stats.isDirectory()) {
            try {
              const entries = await readdir(absoluteFilename, {
                withFileTypes: true,
              })
              const MAX_DIR_ENTRIES = 1000
              const truncated = entries.length > MAX_DIR_ENTRIES
              const names = entries.slice(0, MAX_DIR_ENTRIES).map(e => e.name)
              if (truncated) {
                names.push(
                  `\u2026 and ${entries.length - MAX_DIR_ENTRIES} more entries`,
                )
              }
              const stdout = names.join('\n')

              return {
                type: 'directory' as const,
                path: absoluteFilename,
                content: stdout,
                displayPath: relative(getCwd(), absoluteFilename),
              }
            } catch {
              return null
            }
          }
        } catch {
          // If stat fails, continue with file logic
        }

        return await generateFileAttachment(
          absoluteFilename,
          toolUseContext,
          'tengu_at_mention_extracting_filename_success',
          'tengu_at_mention_extracting_filename_error',
          'at-mention',
          {
            offset: lineStart,
            limit: lineEnd && lineStart ? lineEnd - lineStart + 1 : undefined,
          },
        )
      } catch {}
    }),
  )
  return results.filter(Boolean) as Attachment[]
}

function processAgentMentions(
  input: string,
  agents: AgentDefinition[],
): Attachment[] {
  const agentMentions = extractAgentMentions(input)
  if (agentMentions.length === 0) return []

  const results = agentMentions.map(mention => {
    const agentType = mention.replace('agent-', '')
    const agentDef = agents.find(def => def.agentType === agentType)

    if (!agentDef) {
      return null
    }

    return {
      type: 'agent_mention' as const,
      agentType: agentDef.agentType,
    }
  })

  return results.filter(
    (result): result is NonNullable<typeof result> => result !== null,
  )
}

async function processMcpResourceAttachments(
  input: string,
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const resourceMentions = extractMcpResourceMentions(input)
  if (resourceMentions.length === 0) return []

  const mcpClients = toolUseContext.options.mcpClients || []

  const results = await Promise.all(
    resourceMentions.map(async mention => {
      try {
        const [serverName, ...uriParts] = mention.split(':')
        const uri = uriParts.join(':') // Rejoin in case URI contains colons

        if (!serverName || !uri) {
          return null
        }

        // Find the MCP client
        const client = mcpClients.find(c => c.name === serverName)
        if (!client || client.type !== 'connected') {
          return null
        }

        // Find the resource in available resources to get its metadata
        const serverResources =
          toolUseContext.options.mcpResources?.[serverName] || []
        const resourceInfo = serverResources.find(r => r.uri === uri)
        if (!resourceInfo) {
          return null
        }

        try {
          const result = await client.client.readResource({
            uri,
          })

          return {
            type: 'mcp_resource' as const,
            server: serverName,
            uri,
            name: resourceInfo.name || uri,
            description: resourceInfo.description,
            content: result,
          }
        } catch (error) {
          logError(error)
          return null
        }
      } catch {
        return null
      }
    }),
  )

  return results.filter(
    (result): result is NonNullable<typeof result> => result !== null,
  ) as Attachment[]
}

export async function getChangedFiles(
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const filePaths = cacheKeys(toolUseContext.readFileState)
  if (filePaths.length === 0) return []

  const appState = toolUseContext.getAppState()
  const results = await Promise.all(
    filePaths.map(async filePath => {
      const fileState = toolUseContext.readFileState.get(filePath)
      if (!fileState) return null

      const normalizedPath = expandPath(filePath)

      // Check if file has a deny rule configured
      if (isFileReadDenied(normalizedPath, appState.toolPermissionContext)) {
        return null
      }

      try {
        const mtime = await getFileModificationTimeAsync(normalizedPath)
        if (mtime <= fileState.timestamp) {
          return null
        }

        const fileInput = {
          file_path: normalizedPath,
          offset: fileState.offset,
          limit: fileState.limit,
        }

        // Validate file path is valid
        const isValid = await FileReadTool.validateInput(
          fileInput,
          toolUseContext,
        )
        if (!isValid.result) {
          return null
        }

        const result = await FileReadTool.call(fileInput, toolUseContext)
        // Extract only the changed section
        if (result.data.type === 'text') {
          // A ranged read re-reads the SAME window it cached, so compare
          // like-for-like: the ledger normally holds the whole current file
          // (see FileReadTool), so slice out the cached window; huge-file
          // ledgers already hold only the shown slice (contentFirstLine
          // set) and compare directly. Diffing a window against the full
          // file would report every line outside the window as deleted.
          const priorContent =
            fileState.contentFirstLine === undefined &&
            fileState.offset !== undefined &&
            fileState.limit !== undefined
              ? fileState.content
                  .split('\n')
                  .slice(
                    Math.max(fileState.offset - 1, 0),
                    fileState.offset - 1 + fileState.limit,
                  )
                  .join('\n')
              : fileState.content
          const snippet = getSnippetForTwoFileDiff(
            priorContent,
            result.data.file.content,
          )

          // File was touched but not modified
          if (snippet === '') {
            return null
          }

          return {
            type: 'edited_text_file' as const,
            filename: normalizedPath,
            snippet,
          }
        }

        // For non-text files (images), apply the same token limit logic as FileReadTool
        if (result.data.type === 'image') {
          try {
            const data = await readImageWithTokenBudget(normalizedPath)
            return {
              type: 'edited_image_file' as const,
              filename: normalizedPath,
              content: data,
            }
          } catch (compressionError) {
            logError(compressionError)
            return null
          }
        }

        // notebook / pdf / parts — no diff representation; explicitly
        // null so the map callback has no implicit-undefined path.
        return null
      } catch (err) {
        // Evict ONLY on ENOENT (file truly deleted). Transient stat
        // failures — atomic-save races (editor writes tmp→rename and
        // stat hits the gap), EACCES churn, network-FS hiccups — must
        // NOT evict, or the next Edit fails code-6 even though the
        // file still exists and the model just read it. VS Code
        // auto-save/format-on-save hits this race especially often.
        // See regression analysis on PR #18525.
        if (isENOENT(err)) {
          toolUseContext.readFileState.delete(filePath)
        }
        return null
      }
    }),
  )
  return results.filter(result => result != null) as Attachment[]
}

/**
 * Processes paths that need nested memory attachments and checks for nested CLAUDE.md files
 * Uses nestedMemoryAttachmentTriggers field from ToolUseContext
 */
async function getNestedMemoryAttachments(
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  // Check triggers first — getAppState() waits for a React render cycle,
  // and the common case is an empty trigger set.
  if (
    !toolUseContext.nestedMemoryAttachmentTriggers ||
    toolUseContext.nestedMemoryAttachmentTriggers.size === 0
  ) {
    return []
  }

  const appState = toolUseContext.getAppState()
  const attachments: Attachment[] = []

  for (const filePath of toolUseContext.nestedMemoryAttachmentTriggers) {
    const nestedAttachments = await getNestedMemoryAttachmentsForFile(
      filePath,
      toolUseContext,
      appState,
    )
    attachments.push(...nestedAttachments)
  }

  toolUseContext.nestedMemoryAttachmentTriggers.clear()

  return attachments
}

async function getRelevantMemoryAttachments(
  input: string,
  agents: AgentDefinition[],
  readFileState: FileStateCache,
  recentTools: readonly string[],
  signal: AbortSignal,
  alreadySurfaced: ReadonlySet<string>,
): Promise<Attachment[]> {
  // If an agent is @-mentioned, search only its memory dir (isolation).
  // Otherwise search the auto-memory dir.
  const memoryDirs = extractAgentMentions(input).flatMap(mention => {
    const agentType = mention.replace('agent-', '')
    const agentDef = agents.find(def => def.agentType === agentType)
    return agentDef?.memory
      ? [getAgentMemoryDir(agentType, agentDef.memory)]
      : []
  })
  const dirs = memoryDirs.length > 0 ? memoryDirs : [getAutoMemPath()]

  const allResults = await Promise.all(
    dirs.map(dir =>
      findRelevantMemories(
        input,
        dir,
        signal,
        recentTools,
        alreadySurfaced,
      ).catch(() => []),
    ),
  )
  // alreadySurfaced is filtered inside the selector so Sonnet spends its
  // 5-slot budget on fresh candidates; readFileState catches files the
  // model read via FileReadTool. The redundant alreadySurfaced check here
  // is a belt-and-suspenders guard (multi-dir results may re-introduce a
  // path the selector filtered in a different dir).
  const selected = allResults
    .flat()
    .filter(m => !readFileState.has(m.path) && !alreadySurfaced.has(m.path))
    .slice(0, 5)

  const memories = await readMemoriesForSurfacing(selected, signal)

  if (memories.length === 0) {
    return []
  }
  return [{ type: 'relevant_memories' as const, memories }]
}

/**
 * Scan messages for past relevant_memories attachments.  Returns both the
 * set of surfaced paths (for selector de-dup) and cumulative byte count
 * (for session-total throttle).  Scanning messages rather than tracking
 * in toolUseContext means compact naturally resets both — old attachments
 * are gone from the compacted transcript, so re-surfacing is valid again.
 */
export function collectSurfacedMemories(messages: ReadonlyArray<Message>): {
  paths: Set<string>
  totalBytes: number
} {
  const paths = new Set<string>()
  let totalBytes = 0
  for (const m of messages) {
    if (m.type === 'attachment' && m.attachment.type === 'relevant_memories') {
      for (const mem of m.attachment.memories) {
        paths.add(mem.path)
        totalBytes += mem.content.length
      }
    }
  }
  return { paths, totalBytes }
}

/**
 * Reads a set of relevance-ranked memory files for injection as
 * <system-reminder> attachments. Enforces both MAX_MEMORY_LINES and
 * MAX_MEMORY_BYTES via readFileInRange's truncateOnByteLimit option.
 * Truncation surfaces partial
 * content with a note rather than dropping the file — findRelevantMemories
 * already picked this as most-relevant, so the frontmatter + opening context
 * is worth surfacing even if later lines are cut.
 *
 * Exported for direct testing without mocking the ranker + GB gates.
 */
export async function readMemoriesForSurfacing(
  selected: ReadonlyArray<{ path: string; mtimeMs: number }>,
  signal?: AbortSignal,
): Promise<
  Array<{
    path: string
    content: string
    mtimeMs: number
    header: string
    limit?: number
  }>
> {
  const maxLines = getMaxMemoryLines()
  const maxBytes = getMaxMemoryBytes()
  const results = await Promise.all(
    selected.map(async ({ path: filePath, mtimeMs }) => {
      try {
        const result = await readFileInRange(
          filePath,
          0,
          maxLines,
          maxBytes,
          signal,
          { truncateOnByteLimit: true },
        )
        const truncated =
          result.totalLines > maxLines || result.truncatedByBytes
        const content = truncated
          ? result.content +
            `\n\n> This memory file was truncated (${result.truncatedByBytes ? `${maxBytes} byte limit` : `first ${maxLines} lines`}). Use the ${FILE_READ_TOOL_NAME} tool to view the complete file at: ${filePath}`
          : result.content
        return {
          path: filePath,
          content,
          mtimeMs,
          header: memoryHeader(filePath, mtimeMs),
          limit: truncated ? result.lineCount : undefined,
        }
      } catch {
        return null
      }
    }),
  )
  return results.filter(r => r !== null)
}

/**
 * Header string for a relevant-memory block.  Exported so messages.ts
 * can fall back for resumed sessions where the stored header is missing.
 */
export function memoryHeader(path: string, mtimeMs: number): string {
  const staleness = memoryFreshnessText(mtimeMs)
  return staleness
    ? `${staleness}\n\nMemory: ${path}:`
    : `Memory (saved ${memoryAge(mtimeMs)}): ${path}:`
}

/**
 * A memory relevance-selector prefetch handle. The promise is started once
 * per user turn and runs while the main model streams and tools execute.
 * At the collect point (post-tools), the caller reads settledAt to
 * consume-if-ready or skip-and-retry-next-iteration — the prefetch never
 * blocks the turn.
 *
 * Disposable: query.ts binds with `using`, so [Symbol.dispose] fires on all
 * generator exit paths (return, throw, .return() closure) — aborting the
 * in-flight request and emitting terminal telemetry without instrumenting
 * each of the ~13 return sites inside the while loop.
 */
export type MemoryPrefetch = {
  promise: Promise<Attachment[]>
  /** Set by promise.finally(). null until the promise settles. */
  settledAt: number | null
  /** Set by the collect point in query.ts. -1 until consumed. */
  consumedOnIteration: number
  [Symbol.dispose](): void
}

/**
 * Starts the relevant memory search as an async prefetch.
 * Extracts the last real user prompt from messages (skipping isMeta system
 * injections) and kicks off a non-blocking search. Returns a Disposable
 * handle with settlement tracking. Bound with `using` in query.ts.
 */
export function startRelevantMemoryPrefetch(
  messages: ReadonlyArray<Message>,
  toolUseContext: ToolUseContext,
): MemoryPrefetch | undefined {
  if (!isAutoMemoryEnabled() || false) {
    return undefined
  }

  const lastUserMessage = messages.findLast(m => m.type === 'user' && !m.isMeta)
  if (!lastUserMessage) {
    return undefined
  }

  const input = getUserMessageText(lastUserMessage)
  // Single-word prompts lack enough context for meaningful term extraction
  if (!input || !/\s/.test(input.trim())) {
    return undefined
  }

  const surfaced = collectSurfacedMemories(messages)
  if (surfaced.totalBytes >= RELEVANT_MEMORIES_CONFIG.MAX_SESSION_BYTES) {
    return undefined
  }

  // Chained to the turn-level abort so user Escape cancels the sideQuery
  // immediately, not just on [Symbol.dispose] when queryLoop exits.
  const controller = createChildAbortController(toolUseContext.abortController)
  const firedAt = Date.now()
  const promise = getRelevantMemoryAttachments(
    input,
    toolUseContext.options.agentDefinitions.activeAgents,
    toolUseContext.readFileState,
    collectRecentSuccessfulTools(messages, lastUserMessage),
    controller.signal,
    surfaced.paths,
  ).catch(e => {
    if (!isAbortError(e)) {
      logError(e)
    }
    return []
  })

  const handle: MemoryPrefetch = {
    promise,
    settledAt: null,
    consumedOnIteration: -1,
    [Symbol.dispose]() {
      controller.abort()
    },
  }
  void promise.finally(() => {
    handle.settledAt = Date.now()
  })
  return handle
}

type ToolResultBlock = {
  type: 'tool_result'
  tool_use_id: string
  is_error?: boolean
}

function isToolResultBlock(b: unknown): b is ToolResultBlock {
  return (
    typeof b === 'object' &&
    b !== null &&
    (b as ToolResultBlock).type === 'tool_result' &&
    typeof (b as ToolResultBlock).tool_use_id === 'string'
  )
}

/**
 * Check whether a user message's content contains tool_result blocks.
 * Checking `toolUseResult === undefined` alone is unreliable: sub-agent tool
 * result messages set `toolUseResult` to `undefined` whenever their context
 * has the field dropped, so the content blocks are the source of truth.
 */
function hasToolResultContent(content: unknown): boolean {
  return Array.isArray(content) && content.some(isToolResultBlock)
}

/**
 * Tools that succeeded (and never errored) since the previous real turn
 * boundary.  The memory selector uses this to suppress docs about tools
 * that are working — surfacing reference material for a tool the model
 * is already calling successfully is noise.
 *
 * Any error → tool excluded (model is struggling, docs stay available).
 * No result yet → also excluded (outcome unknown).
 *
 * tool_use lives in assistant content; tool_result in user content
 * (toolUseResult set, isMeta undefined).  Both are within the scan window.
 * Backward scan sees results before uses so we collect both by id and
 * resolve after.
 */
export function collectRecentSuccessfulTools(
  messages: ReadonlyArray<Message>,
  lastUserMessage: Message,
): readonly string[] {
  const useIdToName = new Map<string, string>()
  const resultByUseId = new Map<string, boolean>()
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!m) continue
    if (isHumanTurn(m) && m !== lastUserMessage) break
    if (m.type === 'assistant' && typeof m.message.content !== 'string') {
      for (const block of m.message.content) {
        if (block.type === 'tool_use') useIdToName.set(block.id, block.name)
      }
    } else if (
      m.type === 'user' &&
      'message' in m &&
      Array.isArray(m.message.content)
    ) {
      for (const block of m.message.content) {
        if (isToolResultBlock(block)) {
          resultByUseId.set(block.tool_use_id, block.is_error === true)
        }
      }
    }
  }
  const failed = new Set<string>()
  const succeeded = new Set<string>()
  for (const [id, name] of useIdToName) {
    const errored = resultByUseId.get(id)
    if (errored === undefined) continue
    if (errored) {
      failed.add(name)
    } else {
      succeeded.add(name)
    }
  }
  return [...succeeded].filter(t => !failed.has(t))
}

/**
 * Filters prefetched memory attachments to exclude memories the model already
 * has in context via FileRead/Write/Edit tool calls (any iteration this turn)
 * or a previous turn's memory surfacing — both tracked in the cumulative
 * readFileState. Survivors are then marked in readFileState so subsequent
 * turns won't re-surface them.
 *
 * The mark-after-filter ordering is load-bearing: readMemoriesForSurfacing
 * used to write to readFileState during the prefetch, which meant the filter
 * saw every prefetch-selected path as "already in context" and dropped them
 * all (self-referential filter). Deferring the write to here, after the
 * filter runs, breaks that cycle while still deduping against tool calls
 * from any iteration.
 */
export function filterDuplicateMemoryAttachments(
  attachments: Attachment[],
  readFileState: FileStateCache,
): Attachment[] {
  return attachments
    .map(attachment => {
      if (attachment.type !== 'relevant_memories') return attachment
      const filtered = attachment.memories.filter(
        m => !readFileState.has(m.path),
      )
      for (const m of filtered) {
        readFileState.set(m.path, {
          content: m.content,
          timestamp: m.mtimeMs,
          offset: undefined,
          limit: m.limit,
        })
      }
      return filtered.length > 0 ? { ...attachment, memories: filtered } : null
    })
    .filter((a): a is Attachment => a !== null)
}

/**
 * Processes skill directories that were discovered during file operations.
 * Uses dynamicSkillDirTriggers field from ToolUseContext
 */
async function getDynamicSkillAttachments(
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const attachments: Attachment[] = []

  if (
    toolUseContext.dynamicSkillDirTriggers &&
    toolUseContext.dynamicSkillDirTriggers.size > 0
  ) {
    // Parallelize: readdir all skill dirs concurrently
    const perDirResults = await Promise.all(
      Array.from(toolUseContext.dynamicSkillDirTriggers).map(async skillDir => {
        try {
          const entries = await readdir(skillDir, { withFileTypes: true })
          const candidates = entries
            .filter(e => e.isDirectory() || e.isSymbolicLink())
            .map(e => e.name)
          // Parallelize: stat all SKILL.md candidates concurrently
          const checked = await Promise.all(
            candidates.map(async name => {
              try {
                await stat(resolve(skillDir, name, 'SKILL.md'))
                return name
              } catch {
                return null // SKILL.md doesn't exist, skip this entry
              }
            }),
          )
          return {
            skillDir,
            skillNames: checked.filter((n): n is string => n !== null),
          }
        } catch {
          // Ignore errors reading skill directories (e.g., directory doesn't exist)
          return { skillDir, skillNames: [] }
        }
      }),
    )

    for (const { skillDir, skillNames } of perDirResults) {
      if (skillNames.length > 0) {
        attachments.push({
          type: 'dynamic_skill',
          skillDir,
          skillNames,
          displayPath: relative(getCwd(), skillDir),
        })
      }
    }

    toolUseContext.dynamicSkillDirTriggers.clear()
  }

  return attachments
}

// Track which skills have been sent to avoid re-sending. Keyed by agentId
// (empty string = main thread) so subagents get their own turn-0 listing.
const sentSkillNames = new Map<string, Set<string>>()

// Called when the skill set genuinely changes (plugin reload, skill file
// change on disk) so new skills get announced. NOT called on compact — compact
// restores only a names-only allowlist rather than re-injecting descriptions.
export function resetSentSkillNames(): void {
  sentSkillNames.clear()
  suppressNext = false
}

/**
 * Suppress the next skill-listing injection. Called by conversationRecovery
 * on --resume when a skill_listing attachment already exists in the
 * transcript.
 *
 * `sentSkillNames` is module-scope — process-local. Each `claude -p` spawn
 * starts with an empty Map, so without this every resume re-injects the
 * full ~600-token listing even though it's already in the conversation from
 * the prior process. Shows up on every --resume; particularly loud for
 * daemons that respawn frequently.
 *
 * Trade-off: skills added between sessions won't be announced until the
 * next non-resume session. Acceptable — skill_listing was never meant to
 * cover cross-process deltas, and the agent can still call them (they're
 * in the Skill tool's runtime registry regardless).
 */
export function suppressNextSkillListing(): void {
  suppressNext = true
}
let suppressNext = false

function hasSkillTool(toolUseContext: ToolUseContext): boolean {
  return toolUseContext.options.tools.some(t =>
    toolMatchesName(t, SKILL_TOOL_NAME),
  )
}

export async function getPostCompactSkillListingAttachment(
  toolUseContext: ToolUseContext,
): Promise<Attachment | null> {
  if (!hasSkillTool(toolUseContext)) {
    return null
  }

  const allCommands = await getSkillToolCommands(getProjectRoot())
  if (allCommands.length === 0) {
    return null
  }

  return {
    type: 'skill_listing',
    content: formatSkillNamesOnly(allCommands),
    skillCount: allCommands.length,
    isInitial: false,
  }
}

export async function getSkillListingAttachments(
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  if (process.env.NODE_ENV === 'test') {
    return []
  }

  // Skip skill listing for agents that don't have the Skill tool — they can't use skills directly.
  if (!hasSkillTool(toolUseContext)) {
    return []
  }

  const cwd = getProjectRoot()
  const allCommands = await getSkillToolCommands(cwd)

  const agentKey = toolUseContext.agentId ?? ''
  let sent = sentSkillNames.get(agentKey)
  if (!sent) {
    sent = new Set()
    sentSkillNames.set(agentKey, sent)
  }

  // Resume path: prior process already injected a listing; it's in the
  // transcript. Mark everything current as sent so only post-resume deltas
  // (skills loaded later via /reload-plugins etc) get announced.
  if (suppressNext) {
    suppressNext = false
    for (const cmd of allCommands) {
      sent.add(cmd.name)
    }
    return []
  }

  // Find skills we haven't sent yet
  const newSkills = allCommands.filter(cmd => !sent.has(cmd.name))

  if (newSkills.length === 0) {
    return []
  }

  // If no skills have been sent yet, this is the initial batch
  const isInitial = sent.size === 0

  // Mark as sent
  for (const cmd of newSkills) {
    sent.add(cmd.name)
  }

  logForDebugging(
    `Sending ${newSkills.length} skills via attachment (${isInitial ? 'initial' : 'dynamic'}, ${sent.size} total sent)`,
  )

  // Format within budget using existing logic
  const contextWindowTokens = getContextWindowForModel(
    toolUseContext.options.mainLoopModel,
    getSdkBetas(),
  )
  const content = formatCommandsWithinBudget(newSkills, contextWindowTokens)

  return [
    {
      type: 'skill_listing',
      content,
      skillCount: newSkills.length,
      isInitial,
    },
  ]
}

export function extractAtMentionedFiles(content: string): string[] {
  // Extract filenames mentioned with @ symbol, including line range syntax: @file.txt#L10-20
  // Also supports quoted paths for files with spaces: @"my/file with spaces.txt"
  // Example: "foo bar @baz moo" would extract "baz"
  // Example: 'check @"my file.txt" please' would extract "my file.txt"

  // Two patterns: quoted paths and regular paths
  const quotedAtMentionRegex = /(^|\s)@"([^"]+)"/g
  const regularAtMentionRegex = /(^|\s)@([^\s]+)\b/g

  const quotedMatches: string[] = []
  const regularMatches: string[] = []

  // Extract quoted mentions first (skip agent mentions like @"code-reviewer (agent)")
  let match
  while ((match = quotedAtMentionRegex.exec(content)) !== null) {
    if (match[2] && !match[2].endsWith(' (agent)')) {
      quotedMatches.push(match[2]) // The content inside quotes
    }
  }

  // Extract regular mentions
  const regularMatchArray = content.match(regularAtMentionRegex) || []
  regularMatchArray.forEach(match => {
    const filename = match.slice(match.indexOf('@') + 1)
    // Don't include if it starts with a quote (already handled as quoted)
    if (!filename.startsWith('"')) {
      regularMatches.push(filename)
    }
  })

  // Combine and deduplicate
  return uniq([...quotedMatches, ...regularMatches])
}

export function extractMcpResourceMentions(content: string): string[] {
  // Extract MCP resources mentioned with @ symbol in format @server:uri
  // Example: "@server1:resource/path" would extract "server1:resource/path"
  const atMentionRegex = /(^|\s)@([^\s]+:[^\s]+)\b/g
  const matches = content.match(atMentionRegex) || []

  // Remove the prefix (everything before @) from each match
  return uniq(matches.map(match => match.slice(match.indexOf('@') + 1)))
}

export function extractAgentMentions(content: string): string[] {
  // Extract agent mentions in two formats:
  // 1. @agent-<agent-type> (legacy/manual typing)
  //    Example: "@agent-code-elegance-refiner" → "agent-code-elegance-refiner"
  // 2. @"<agent-type> (agent)" (from autocomplete selection)
  //    Example: '@"code-reviewer (agent)"' → "code-reviewer"
  // Supports colons, dots, and at-signs for plugin-scoped agents like "@agent-asana:project-status-updater"
  const results: string[] = []

  // Match quoted format: @"<type> (agent)"
  const quotedAgentRegex = /(^|\s)@"([\w:.@-]+) \(agent\)"/g
  let match
  while ((match = quotedAgentRegex.exec(content)) !== null) {
    if (match[2]) {
      results.push(match[2])
    }
  }

  // Match unquoted format: @agent-<type>
  const unquotedAgentRegex = /(^|\s)@(agent-[\w:.@-]+)/g
  const unquotedMatches = content.match(unquotedAgentRegex) || []
  for (const m of unquotedMatches) {
    results.push(m.slice(m.indexOf('@') + 1))
  }

  return uniq(results)
}

interface AtMentionedFileLines {
  filename: string
  lineStart?: number
  lineEnd?: number
}

export function parseAtMentionedFileLines(
  mention: string,
): AtMentionedFileLines {
  // Parse mentions like "file.txt#L10-20", "file.txt#heading", or just "file.txt"
  // Supports line ranges (#L10, #L10-20) and strips non-line-range fragments (#heading)
  const match = mention.match(/^([^#]+)(?:#L(\d+)(?:-(\d+))?)?(?:#[^#]*)?$/)

  if (!match) {
    return { filename: mention }
  }

  const [, filename, lineStartStr, lineEndStr] = match
  const lineStart = lineStartStr ? parseInt(lineStartStr, 10) : undefined
  const lineEnd = lineEndStr ? parseInt(lineEndStr, 10) : lineStart

  return { filename: filename ?? mention, lineStart, lineEnd }
}

async function getDiagnosticAttachments(
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  // Diagnostics are only useful if the agent has the Bash tool to act on them
  if (
    !toolUseContext.options.tools.some(t => toolMatchesName(t, BASH_TOOL_NAME))
  ) {
    return []
  }

  // Get new diagnostics from the tracker (IDE diagnostics via MCP)
  const newDiagnostics = await diagnosticTracker.getNewDiagnostics()
  if (newDiagnostics.length === 0) {
    return []
  }

  return [
    {
      type: 'diagnostics',
      files: newDiagnostics,
      isNew: true,
    },
  ]
}

export async function* getAttachmentMessages(
  input: string | null,
  toolUseContext: ToolUseContext,
  ideSelection: IDESelection | null,
  queuedCommands: QueuedCommand[],
  messages?: Message[],
  querySource?: QuerySource,
  options?: GetAttachmentsOptions,
): AsyncGenerator<AttachmentMessage, void> {
  // Keystroke-time prefetch results arrive via options.precomputedUserInput
  // for matching drafts; everything else (slash prompts, queued-command
  // re-arms, stale drafts) still computes here.
  const attachments = await getAttachments(
    input,
    toolUseContext,
    ideSelection,
    queuedCommands,
    messages,
    querySource,
    options,
  )

  if (attachments.length === 0) {
    return
  }

  for (const attachment of attachments) {
    yield createAttachmentMessage(attachment)
  }
}

/**
 * Generates a file attachment by reading a file with proper validation and truncation.
 * This is the core file reading logic shared between @-mentioned files and post-compact restoration.
 *
 * @param filename The absolute path to the file to read
 * @param toolUseContext The tool use context for calling FileReadTool
 * @param options Optional configuration for file reading
 * @returns A new_file attachment or null if the file couldn't be read
 */
/**
 * Check if a PDF file should be represented as a lightweight reference
 * instead of being inlined. Returns a PDFReferenceAttachment for large PDFs
 * (more than PDF_AT_MENTION_INLINE_THRESHOLD pages), or null otherwise.
 */
export async function tryGetPDFReference(
  filename: string,
): Promise<PDFReferenceAttachment | null> {
  const ext = parse(filename).ext.toLowerCase()
  if (!isPDFExtension(ext)) {
    return null
  }
  try {
    const [stats, pageCount] = await Promise.all([
      getFsImplementation().stat(filename),
      getPDFPageCount(filename),
    ])
    // Use page count if available, otherwise fall back to size heuristic (~100KB per page)
    const effectivePageCount = pageCount ?? Math.ceil(stats.size / (100 * 1024))
    if (effectivePageCount > PDF_AT_MENTION_INLINE_THRESHOLD) {
      return {
        type: 'pdf_reference',
        filename,
        pageCount: effectivePageCount,
        fileSize: stats.size,
        displayPath: relative(getCwd(), filename),
      }
    }
  } catch {
    // If we can't stat the file, return null to proceed with normal reading
  }
  return null
}

export async function generateFileAttachment(
  filename: string,
  toolUseContext: ToolUseContext,
  successEventName: string,
  errorEventName: string,
  mode: 'compact' | 'at-mention',
  options?: {
    offset?: number
    limit?: number
  },
): Promise<
  | FileAttachment
  | CompactFileReferenceAttachment
  | PDFReferenceAttachment
  | AlreadyReadFileAttachment
  | null
> {
  const { offset, limit } = options ?? {}

  // Check if file has a deny rule configured
  const appState = toolUseContext.getAppState()
  if (isFileReadDenied(filename, appState.toolPermissionContext)) {
    return null
  }

  // Check file size before attempting to read (skip for PDFs — they have their own size/page handling below)
  if (
    mode === 'at-mention' &&
    !isFileWithinReadSizeLimit(
      filename,
      getDefaultFileReadingLimits().maxSizeBytes,
    )
  ) {
    const ext = parse(filename).ext.toLowerCase()
    if (!isPDFExtension(ext)) {
      try {
        const stats = await getFsImplementation().stat(filename)
        return null
      } catch {
        // If we can't stat the file, proceed with normal reading (will fail later if file doesn't exist)
      }
    }
  }

  // For large PDFs on @ mention, return a lightweight reference instead of inlining
  if (mode === 'at-mention') {
    const pdfRef = await tryGetPDFReference(filename)
    if (pdfRef) {
      return pdfRef
    }
  }

  // Check if file is already in context with latest version
  const existingFileState = toolUseContext.readFileState.get(filename)
  if (existingFileState && mode === 'at-mention') {
    try {
      // Check if the file has been modified since we last read it
      const mtimeMs = await getFileModificationTimeAsync(filename)

      // Handle timestamp format inconsistency:
      // - FileReadTool stores Date.now() (current time when read)
      // - FileEdit/WriteTools store mtimeMs (file modification time)
      //
      // If timestamp > mtimeMs, it was stored by FileReadTool using Date.now()
      // In this case, we should not use the optimization since we can't reliably
      // compare modification times. Only use optimization when timestamp <= mtimeMs,
      // indicating it was stored by FileEdit/WriteTool with actual mtimeMs.

      if (
        existingFileState.timestamp <= mtimeMs &&
        mtimeMs === existingFileState.timestamp
      ) {
        // File hasn't been modified, return already_read_file attachment
        // This tells the system the file is already in context and doesn't need to be sent to API
        return {
          type: 'already_read_file',
          filename,
          displayPath: relative(getCwd(), filename),
          content: {
            type: 'text',
            file: {
              filePath: filename,
              content: existingFileState.content,
              numLines: countCharInString(existingFileState.content, '\n') + 1,
              startLine: offset ?? 1,
              totalLines:
                countCharInString(existingFileState.content, '\n') + 1,
            },
          },
        }
      }
    } catch {
      // If we can't stat the file, proceed with normal reading
    }
  }

  try {
    const fileInput = {
      file_path: filename,
      offset,
      limit,
    }

    async function readTruncatedFile(): Promise<
      | FileAttachment
      | CompactFileReferenceAttachment
      | AlreadyReadFileAttachment
      | null
    > {
      if (mode === 'compact') {
        return {
          type: 'compact_file_reference',
          filename,
          displayPath: relative(getCwd(), filename),
        }
      }

      // Check deny rules before reading truncated file
      const appState = toolUseContext.getAppState()
      if (isFileReadDenied(filename, appState.toolPermissionContext)) {
        return null
      }

      try {
        // Read only the first MAX_LINES_TO_READ lines for files that are too large
        const truncatedInput = {
          file_path: filename,
          offset: offset ?? 1,
          limit: MAX_LINES_TO_READ,
        }
        const result = await FileReadTool.call(truncatedInput, toolUseContext)

        return {
          type: 'file' as const,
          filename,
          content: result.data,
          truncated: true,
          displayPath: relative(getCwd(), filename),
        }
      } catch {
        return null
      }
    }

    // Validate file path is valid
    const isValid = await FileReadTool.validateInput(fileInput, toolUseContext)
    if (!isValid.result) {
      return null
    }

    try {
      const result = await FileReadTool.call(fileInput, toolUseContext)
      return {
        type: 'file',
        filename,
        content: result.data,
        displayPath: relative(getCwd(), filename),
      }
    } catch (error) {
      if (
        error instanceof MaxFileReadTokenExceededError ||
        error instanceof FileTooLargeError
      ) {
        return await readTruncatedFile()
      }
      throw error
    }
  } catch {
    return null
  }
}

export function createAttachmentMessage(
  attachment: Attachment,
): AttachmentMessage {
  return {
    attachment,
    type: 'attachment',
    uuid: randomUUID(),
    timestamp: new Date().toISOString(),
  }
}

/**
 * The session-context carrier group: announced at session start (and at the
 * compact re-announce / runAgent.ts turn-0 seed), not tied to the user's
 * input. Same set as the context-group ordering comment in getAttachments.
 * assistant_context_files is excluded: it reuses the generic file-carrier
 * types that also serve user-input attachments.
 */
export const CONTEXT_GROUP_ATTACHMENT_TYPES: ReadonlySet<Attachment['type']> =
  new Set([
    'assistant_mode',
    'coordinator_mode',
    'session_guidance',
    'git_instructions',
    'companion_intro',
    'deferred_tools_delta',
    'mcp_instructions_delta',
    'mcp_tools_delta',
    'agent_listing_delta',
    'skill_listing',
  ])

/**
 * Moves session-context announcements ahead of the turn's user messages so
 * the model reads the context group before the question it frames. The
 * transcript persists this order, so every later request replays the same
 * bytes from the same position. At request time the session-context insert
 * (insertUserContextFromSnapshot) anchors ahead of the first real user
 * message, and reorderAttachmentsForAPI bubbles these attachments above that
 * isUserContext stop: group first, context facts second, user message last.
 */
export function hoistContextGroupAttachments<T extends Message>(
  messages: T[],
): T[] {
  const firstUser = messages.findIndex(m => m.type === 'user')
  if (firstUser === -1) return messages
  const isHoisted = (m: T, i: number): boolean =>
    i > firstUser &&
    m.type === 'attachment' &&
    CONTEXT_GROUP_ATTACHMENT_TYPES.has(m.attachment.type)
  const hoisted = messages.filter(isHoisted)
  if (hoisted.length === 0) return messages
  const rest = messages.filter((m, i) => !isHoisted(m, i))
  return [...rest.slice(0, firstUser), ...hoisted, ...rest.slice(firstUser)]
}

/**
 * Get attachments for all unified tasks using the Task framework.
 * Replaces the old getBackgroundShellAttachments, getBackgroundRemoteSessionAttachments,
 * and getAsyncAgentAttachments functions.
 */
async function getUnifiedTaskAttachments(
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  const appState = toolUseContext.getAppState()
  const { attachments, updatedTaskOffsets, evictedTaskIds } =
    await generateTaskAttachments(appState)

  applyTaskOffsetsAndEvictions(
    toolUseContext.setAppState,
    updatedTaskOffsets,
    evictedTaskIds,
  )

  // Convert TaskAttachment to Attachment format
  return attachments.map(taskAttachment => ({
    type: 'task_status' as const,
    taskId: taskAttachment.taskId,
    taskType: taskAttachment.taskType,
    status: taskAttachment.status,
    description: taskAttachment.description,
    deltaSummary: taskAttachment.deltaSummary,
    outputFilePath: getTaskOutputPath(taskAttachment.taskId),
  }))
}

async function getAsyncHookResponseAttachments(): Promise<Attachment[]> {
  const responses = await checkForAsyncHookResponses()

  if (responses.length === 0) {
    return []
  }

  logForDebugging(
    `Hooks: getAsyncHookResponseAttachments found ${responses.length} responses`,
  )

  const attachments = responses.map(
    ({
      processId,
      response,
      hookName,
      hookEvent,
      toolName,
      pluginId,
      stdout,
      stderr,
      exitCode,
    }) => {
      logForDebugging(
        `Hooks: Creating attachment for ${processId} (${hookName}): ${jsonStringify(response)}`,
      )
      return {
        type: 'async_hook_response' as const,
        processId,
        hookName,
        hookEvent,
        toolName,
        response,
        stdout,
        stderr,
        exitCode,
      }
    },
  )

  // Remove delivered hooks from registry to prevent re-processing
  if (responses.length > 0) {
    const processIds = responses.map(r => r.processId)
    removeDeliveredAsyncHooks(processIds)
    logForDebugging(
      `Hooks: Removed ${processIds.length} delivered hooks from registry`,
    )
  }

  logForDebugging(
    `Hooks: getAsyncHookResponseAttachments found ${attachments.length} attachments`,
  )

  return attachments
}

function getTokenUsageAttachment(
  messages: Message[],
  model: string,
): Attachment[] {
  if (getInitialSettings().tokenUsageAttachment !== true) {
    return []
  }

  const contextWindow = getConfiguredContextWindowSize(model)
  const usedTokens = tokenCountFromLastAPIResponse(messages)

  return [
    {
      type: 'token_usage',
      used: usedTokens,
      total: contextWindow,
      remaining: contextWindow - usedTokens,
    },
  ]
}

type TaskListActivity = {
  kind: 'task_write' | 'reminder' | 'none'
  rounds: number
}

function containsTaskWrite(message: AssistantMessage): boolean {
  const content = message.message?.content
  if (!Array.isArray(content)) return false
  return content.some(
    block =>
      block.type === 'tool_use' &&
      (block.name === TASK_CREATE_TOOL_NAME ||
        block.name === TASK_UPDATE_TOOL_NAME),
  )
}

// Counts assistant responses, keyed by `message.id` — never `uuid`, which is
// per content block and is the bug that got the previous reminder deleted. The
// ROUNDS_BETWEEN_REMINDERS cap is exact: past it neither a task write nor an
// earlier reminder can change the verdict, so the scan stays off full history.
function scanTaskListActivity(messages: Message[]): TaskListActivity {
  let rounds = 0
  let lastCountedKey: string | null = null

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (!message) continue

    if (message.type === 'attachment') {
      if (message.attachment.type === 'stale_task_list') {
        return { kind: 'reminder', rounds }
      }
      continue
    }

    if (message.type !== 'assistant') {
      // Human input and tool results both separate one response from the next.
      lastCountedKey = null
      continue
    }

    if (message.isMeta || message.isApiErrorMessage) continue

    const responseKey =
      message.message?.id || message.requestId || '<anonymous>'
    const alreadyCounted = responseKey === lastCountedKey

    if (containsTaskWrite(message)) {
      // The response that performed the write is round zero.
      return {
        kind: 'task_write',
        rounds: alreadyCounted ? rounds - 1 : rounds,
      }
    }
    if (alreadyCounted) continue

    lastCountedKey = responseKey
    rounds++
    if (rounds > STALE_TASK_LIST_CONFIG.ROUNDS_BETWEEN_REMINDERS) {
      return { kind: 'none', rounds }
    }
  }

  return { kind: 'none', rounds }
}

// Self-terminating both ways: closing the list out silences it, and the
// reminder it emits suppresses the next until a task write re-arms it.
export async function getStaleTaskListAttachment(
  messages: Message[],
  toolUseContext: ToolUseContext,
): Promise<Attachment[]> {
  if (
    !toolUseContext.options.tools.some(t =>
      toolMatchesName(t, TASK_UPDATE_TOOL_NAME),
    )
  ) {
    return []
  }
  if (messages.length === 0) return []

  const activity = scanTaskListActivity(messages)
  if (activity.kind === 'reminder') return []
  if (activity.rounds < STALE_TASK_LIST_CONFIG.ROUNDS_SINCE_TASK_WRITE) {
    return []
  }

  const tasks = await listTasks(getTaskListId())
  const completedIds = new Set(
    tasks.filter(t => t.status === 'completed').map(t => t.id),
  )
  const openTasks: StaleTaskListItem[] = tasks
    .filter(t => !t.metadata?._internal && t.status !== 'completed')
    .map(t => ({
      id: t.id,
      subject: t.subject,
      status: t.status === 'in_progress' ? 'in_progress' : 'pending',
      ...(t.owner ? { owner: t.owner } : {}),
      blockedBy: t.blockedBy.filter(id => !completedIds.has(id)),
    }))
  if (openTasks.length === 0) return []

  return [
    {
      type: 'stale_task_list',
      roundsSinceTaskWrite: activity.rounds,
      openTasks,
    },
  ]
}

function getMaxBudgetUsdAttachment(maxBudgetUsd?: number): Attachment[] {
  if (maxBudgetUsd === undefined) {
    return []
  }

  const usedCost = getTotalCostUSD()
  const remainingBudget = maxBudgetUsd - usedCost

  return [
    {
      type: 'budget_usd',
      used: usedCost,
      total: maxBudgetUsd,
      remaining: remainingBudget,
    },
  ]
}

/**
 * Get verify plan reminder attachment if the model hasn't called VerifyPlanExecution yet.
 *
 * Module-level feature gate: when VERIFY_PLAN is off at build time, this
 * collapses to `async () => []` and Bun DCEs the turn-count helper plus the
 * 'verify_plan_reminder' attachment type literal.
 */
const getVerifyPlanReminderAttachment: (
  messages: Message[] | undefined,
  toolUseContext: ToolUseContext,
) => Promise<Attachment[]> = feature('VERIFY_PLAN')
  ? async (messages, toolUseContext) => {
      if (!isEnvTruthy(process.env.CLAUDE_CODE_VERIFY_PLAN)) {
        return []
      }

      // Count human turns since plan mode exit (plan_mode_exit attachment).
      // tool_result messages are type:'user' without isMeta, so filter by
      // isHumanTurn — otherwise the reminder fires every ~10 tool calls
      // instead of ~10 human turns.
      const getTurnCount = (ms: Message[]): number => {
        let turnCount = 0
        for (let i = ms.length - 1; i >= 0; i--) {
          const message = ms[i]
          if (message && isHumanTurn(message)) {
            turnCount++
          }
          if (
            message?.type === 'attachment' &&
            message.attachment.type === 'plan_mode_exit'
          ) {
            return turnCount
          }
        }
        return 0
      }

      const appState = toolUseContext.getAppState()
      const pending = appState.pendingPlanVerification

      if (
        !pending ||
        pending.verificationStarted ||
        pending.verificationCompleted
      ) {
        return []
      }

      if (messages && messages.length > 0) {
        const turnCount = getTurnCount(messages)
        if (turnCount === 0 || turnCount % 10 !== 0) {
          return []
        }
      }

      return [{ type: 'verify_plan_reminder' }]
    }
  : async () => []

function isFileReadDenied(
  filePath: string,
  toolPermissionContext: ToolPermissionContext,
): boolean {
  const denyRule = matchingRuleForInput(
    filePath,
    toolPermissionContext,
    'read',
    'deny',
  )
  return denyRule !== null
}
