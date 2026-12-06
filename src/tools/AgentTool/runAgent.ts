import type { UUID } from 'crypto'
import { randomUUID } from 'crypto'
import uniqBy from 'lodash-es/uniqBy.js'
import { logForDebugging } from 'src/utils/debug.js'
import { getProjectRoot, getSessionId } from '../../bootstrap/state.js'
import { getCommand, getSkillToolCommands, hasCommand } from '../../commands.js'
import type { QuerySource } from '../../constants/querySource.js'
import { getSystemContext, getUserContext } from '../../context.js'
import { query } from '../../query.js'
import type { Terminal } from '../../query/transitions.js'
import { cleanupAgentTracking } from '../../services/api/promptCacheBreakDetection.js'
import {
  connectToServer,
  fetchToolsForClient,
} from '../../services/mcp/client.js'
import { getMcpConfigByName } from '../../services/mcp/config.js'
import type {
  MCPServerConnection,
  ScopedMcpServerConfig,
} from '../../services/mcp/types.js'
import type {
  CanUseToolFn,
  CompactProgressEvent,
  Tool,
  Tools,
  ToolUseContext,
} from '../../Tool.js'
import { killShellTasksForAgent } from '../../tasks/LocalShellTask/killShellTasks.js'
import { getRunningOwnedShellTasks } from '../../tasks/ownership.js'
import { executeStopHooks } from '../../utils/hooks.js'
import {
  dequeueAllMatching,
  isAgentAddressedCommand,
  someCommand,
} from '../../utils/messageQueueManager.js'
import {
  getAgentPendingMessageAttachments,
  getAgentPendingMessageCount,
  getQueuedCommandAttachments,
  getSubagentGuidanceAttachment,
} from '../../utils/attachments.js'
import { FinishRunTool } from '../FinishRunTool/FinishRunTool.js'
import { isRealToolUse } from '../FinishRunTool/constants.js'
import {
  ENDED_WITHOUT_FINAL_MESSAGE,
  type AgentRunOutcome,
  implicitEndIsDeliberate,
  MAX_TRUNCATED_END_NUDGES,
  parkedWithTasksReminderText,
  PARK_INITIAL_IDLE_MS,
  PARK_MAX_IDLE_MS,
  parkUntilOwnedTaskSignal,
  agentToolInterruptReason,
  isAgentToolInterruptReason,
  resolveFinishRunOwnedTasksGate,
  runNotEndedReminderText,
} from './agentPark.js'
import {
  DEFAULT_AGENT_PROMPT,
  enhanceSystemPromptWithEnvDetails,
} from './agentPrompt.js'
import {
  setAgentAbortController,
  setAgentParked,
} from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import type { Command } from '../../types/command.js'
import { isAnyReasoningBlock } from '../../types/domainGuards.js'
import type { AgentId } from '../../types/ids.js'
import type {
  AssistantMessage,
  AttachmentMessage,
  Message,
  ProgressMessage,
  RequestStartEvent,
  StreamEvent,
  SystemCompactBoundaryMessage,
  TombstoneMessage,
  ToolUseSummaryMessage,
  UserMessage,
} from '../../types/message.js'
import {
  createAttachmentMessage,
  getGitInstructionsAttachment,
  getMcpInstructionsDeltaAttachment,
  getDeferredToolsDeltaAttachment,
  getMcpToolsDeltaAttachment,
  getSkillListingAttachments,
} from '../../utils/attachments.js'
import { isMemoryFilePath } from '../../utils/claudemd.js'
import { parseEffortValue } from '../../utils/effort.js'
import { AbortError } from '../../utils/errors.js'
import {
  createFileStateCacheWithSizeLimit,
  READ_FILE_STATE_CACHE_SIZE,
} from '../../utils/fileStateCache.js'
import {
  type CacheSafeParams,
  createSubagentContext,
} from '../../utils/forkedAgent.js'
import { registerFrontmatterHooks } from '../../utils/hooks/registerFrontmatterHooks.js'
import { clearSessionHooks } from '../../utils/hooks/sessionHooks.js'
import { executeSubagentStartHooks } from '../../utils/hooks.js'
import {
  createUserMessage,
  isCompactBoundaryMessage,
  pruneMessagesToLastCompactBoundary,
  type StreamingThinking,
} from '../../utils/messages.js'
import { getAgentModel } from '../../utils/model/agent.js'
import { runWithMainLoopModelScope } from '../../utils/model/modelResolution.js'
import { formatSkillLoadingMetadata } from '../../utils/processUserInput/processSlashCommand.js'
import {
  clearAgentTranscriptSubdir,
  getLastLoggedMessageUuid,
  recordSidechainTranscript,
  setAgentTranscriptSubdir,
  writeAgentMetadata,
} from '../../utils/sessionStorage.js'
import { cleanupSubagentTaskList } from '../../utils/tasks.js'
import {
  asSystemPrompt,
  type SystemPrompt,
} from '../../utils/systemPromptType.js'
import {
  isPerfettoTracingEnabled,
  registerAgent as registerPerfettoAgent,
  unregisterAgent as unregisterPerfettoAgent,
} from '../../utils/telemetry/perfettoTracing.js'
import type { ContentReplacementState } from '../../utils/toolResultStorage.js'
import { createAgentId } from '../../utils/uuid.js'
import { resolveAgentTools } from './agentToolUtils.js'
import { type AgentDefinition, isBuiltInAgent } from './loadAgentsDir.js'

/**
 * Initialize agent-specific MCP servers
 * Agents can define their own MCP servers in their frontmatter that are additive
 * to the parent's MCP clients. These servers are connected when the agent starts
 * and cleaned up when the agent finishes.
 *
 * @param agentDefinition The agent definition with optional mcpServers
 * @param parentClients MCP clients inherited from parent context
 * @returns Merged clients (parent + agent-specific), agent MCP tools, and cleanup function
 */
async function initializeAgentMcpServers(
  agentDefinition: AgentDefinition,
  parentClients: MCPServerConnection[],
): Promise<{
  clients: MCPServerConnection[]
  tools: Tools
  cleanup: () => Promise<void>
}> {
  // If no agent-specific servers defined, return parent clients as-is
  if (!agentDefinition.mcpServers?.length) {
    return {
      clients: parentClients,
      tools: [],
      cleanup: async () => {},
    }
  }

  const agentClients: MCPServerConnection[] = []
  // Track which clients were newly created (inline definitions) vs. shared from parent
  // Only newly created clients should be cleaned up when the agent finishes
  const newlyCreatedClients: MCPServerConnection[] = []
  const agentTools: Tool[] = []

  for (const spec of agentDefinition.mcpServers) {
    let config: ScopedMcpServerConfig | null = null
    let name: string
    let isNewlyCreated = false

    if (typeof spec === 'string') {
      // Reference by name - look up in existing MCP configs
      // This uses the memoized connectToServer, so we may get a shared client
      name = spec
      config = getMcpConfigByName(spec)
      if (!config) {
        logForDebugging(
          `[Agent: ${agentDefinition.agentType}] MCP server not found: ${spec}`,
          { level: 'warn' },
        )
        continue
      }
    } else {
      // Inline definition as { [name]: config }
      // These are agent-specific servers that should be cleaned up
      const entries = Object.entries(spec)
      if (entries.length !== 1) {
        logForDebugging(
          `[Agent: ${agentDefinition.agentType}] Invalid MCP server spec: expected exactly one key`,
          { level: 'warn' },
        )
        continue
      }
      const [serverName, serverConfig] = entries[0]!
      name = serverName
      config = {
        ...serverConfig,
        scope: 'dynamic' as const,
      } as ScopedMcpServerConfig
      isNewlyCreated = true
    }

    // Connect to the server
    const client = await connectToServer(name, config)
    agentClients.push(client)
    if (isNewlyCreated) {
      newlyCreatedClients.push(client)
    }

    // Fetch tools if connected
    if (client.type === 'connected') {
      const tools = await fetchToolsForClient(client)
      agentTools.push(...tools)
      logForDebugging(
        `[Agent: ${agentDefinition.agentType}] Connected to MCP server '${name}' with ${tools.length} tools`,
      )
    } else {
      logForDebugging(
        `[Agent: ${agentDefinition.agentType}] Failed to connect to MCP server '${name}': ${client.type}`,
        { level: 'warn' },
      )
    }
  }

  // Create cleanup function for agent-specific servers
  // Only clean up newly created clients (inline definitions), not shared/referenced ones
  // Shared clients (referenced by string name) are memoized and used by the parent context
  const cleanup = async () => {
    for (const client of newlyCreatedClients) {
      if (client.type === 'connected') {
        try {
          await client.cleanup()
        } catch (error) {
          logForDebugging(
            `[Agent: ${agentDefinition.agentType}] Error cleaning up MCP server '${client.name}': ${error}`,
            { level: 'warn' },
          )
        }
      }
    }
  }

  // Return merged clients (parent + agent-specific) and agent tools
  return {
    clients: [...parentClients, ...agentClients],
    tools: agentTools,
    cleanup,
  }
}

type QueryMessage =
  | StreamEvent
  | RequestStartEvent
  | Message
  | ToolUseSummaryMessage
  | TombstoneMessage

/**
 * Carriers that must never enter a subagent's CARRIED context:
 * max_turns_reached is a signal (its effect rides the Terminal return) and
 * structured_output is a per-request UI segment. Everything else an agent's
 * query() yields is recorded and carried. Distinct from the same-named set
 * in sessionStorage.ts, which gates transcript LOGGING.
 */
const NON_CARRIED_ATTACHMENT_TYPES: ReadonlySet<
  import('../../utils/attachments.js').Attachment['type']
> = new Set(['max_turns_reached', 'structured_output'])

/**
 * Type guard to check if a message from query() is a recordable Message type.
 * Matches the types we want to record: assistant, user, progress, or system compact_boundary.
 */
function isRecordableMessage(
  msg: QueryMessage,
): msg is
  | AssistantMessage
  | UserMessage
  | ProgressMessage
  | SystemCompactBoundaryMessage {
  return (
    msg.type === 'assistant' ||
    msg.type === 'user' ||
    msg.type === 'progress' ||
    (msg.type === 'system' &&
      'subtype' in msg &&
      msg.subtype === 'compact_boundary')
  )
}

// Re-exported for consumers that type their iterators against runAgent's
// return (defined in agentPark.ts to keep agentToolUtils cycle-free).
export type { AgentRunOutcome } from './agentPark.js'

export async function* runAgent({
  agentDefinition,
  promptMessages,
  toolUseContext,
  canUseTool,
  isAsync,
  canShowPermissionPrompts,
  forkContextMessages,
  querySource,
  override,
  model,
  maxTurns,
  availableTools,
  allowedTools,
  onCacheSafeParams,
  contentReplacementState,
  worktreePath,
  description,
  parentAgentId,
  transcriptSubdir,
  onQueryProgress,
  onStreamingThinking,
  onCompactProgress,
}: {
  agentDefinition: AgentDefinition
  promptMessages: Message[]
  toolUseContext: ToolUseContext
  canUseTool: CanUseToolFn
  isAsync: boolean
  /** Whether this agent can show permission prompts. Defaults to !isAsync.
   * Set to true for agents that run async but may show permission prompts. */
  canShowPermissionPrompts?: boolean
  forkContextMessages?: Message[]
  querySource: QuerySource
  override?: {
    userContext?: { [k: string]: string }
    systemContext?: { [k: string]: string }
    systemPrompt?: SystemPrompt
    abortController?: AbortController
    agentId?: AgentId
  }
  /** Model override from skill/slash-command frontmatter, set by the caller.
   * The Agent tool never passes this — subagent models are decided by the
   * agent definition, not by the main model. */
  model?: string
  maxTurns?: number
  /** Precomputed tool pool for the worker agent. Computed by the caller
   * (AgentTool.tsx) to avoid a circular dependency between runAgent and tools.ts.
   * Always contains the full tool pool assembled with the worker's own permission
   * mode, independent of the parent's tool restrictions. */
  availableTools: Tools
  /** Tool permission rules to add to the agent's session allow rules.
   * When provided, replaces ALL allow rules so the agent only has what's
   * explicitly listed (parent approvals don't leak through). */
  allowedTools?: string[]
  /** Optional callback invoked with CacheSafeParams after constructing the agent's
   * system prompt, context, and tools. Used by background summarization to fork
   * the agent's conversation for periodic progress summaries. */
  onCacheSafeParams?: (params: CacheSafeParams) => void
  /** Replacement state reconstructed from a resumed sidechain transcript so
   * the same tool results are re-replaced (prompt cache stability). When
   * omitted, createSubagentContext clones the parent's state. */
  contentReplacementState?: ContentReplacementState
  /** Worktree path if the agent was spawned with isolation: "worktree".
   * Persisted to metadata so resume can restore the correct cwd. */
  worktreePath?: string
  /** Original task description from AgentTool input. Persisted to metadata
   * so a resumed agent's notification can show the original description. */
  description?: string
  /** Original spawner for resumed agents, so the parent link survives a resume
   * by a different agent. When omitted, the parent is derived from
   * toolUseContext.agentId (the invoking context of this run). */
  parentAgentId?: string
  /** Optional subdirectory under subagents/ to group this agent's transcript
   * with related ones (e.g. workflows/<runId> for workflow subagents). */
  transcriptSubdir?: string
  /** Optional callback fired on every message yielded by query() — including
   * stream_event deltas that runAgent otherwise drops. Use to detect liveness
   * during long single-block streams (e.g. thinking) where no assistant
   * message is yielded for >60s. */
  onQueryProgress?: () => void
  /** Optional callback receiving updater functions over the live thinking
   * buffer, mirroring the leader's streamingThinking state. Lets the drill-down
   * transcript show the sub-agent's thinking text as it streams. */
  onStreamingThinking?: (
    f: (current: StreamingThinking | null) => StreamingThinking | null,
  ) => void
  /** Optional callback fired as the sub-agent compacts its own context.
   * createSubagentContext deliberately drops the parent's UI callbacks, so
   * this is the only channel by which subagent compaction reaches the UI. */
  onCompactProgress?: (event: CompactProgressEvent) => void
}): AsyncGenerator<Message | StreamEvent, AgentRunOutcome> {
  // Track subagent usage for feature discovery

  const appState = toolUseContext.getAppState()
  const permissionMode = appState.toolPermissionContext.mode
  // Always-shared channel to the root AppState store. toolUseContext.setAppState
  // is a no-op when the *parent* is itself an async agent (nested async→async),
  // so session-scoped writes (hooks, bash tasks) must go through this instead.
  const rootSetAppState =
    toolUseContext.setAppStateForTasks ?? toolUseContext.setAppState

  const resolvedAgentModel = getAgentModel(
    agentDefinition.model,
    toolUseContext.options.mainLoopModel,
    {
      commandModel: model,
      permissionMode,
      roleConfiguredModel: agentDefinition.roleConfiguredModel,
    },
  )

  const agentId = override?.agentId ? override.agentId : createAgentId()

  // Route this agent's transcript into a grouping subdirectory if requested
  // (e.g. workflow subagents write to subagents/workflows/<runId>/).
  if (transcriptSubdir) {
    setAgentTranscriptSubdir(agentId, transcriptSubdir)
  }

  // Register agent in Perfetto trace for hierarchy visualization
  if (isPerfettoTracingEnabled()) {
    const parentId = toolUseContext.agentId ?? getSessionId()
    registerPerfettoAgent(agentId, agentDefinition.agentType, parentId)
  }

  // Handle message forking for context sharing
  // Filter out incomplete tool calls from parent messages to avoid API errors
  const contextMessages: Message[] = forkContextMessages
    ? filterIncompleteToolCalls(forkContextMessages)
    : []
  const initialMessages: Message[] = [...contextMessages, ...promptMessages]

  // createSubagentContext clones the override itself (or the parent's cache
  // when no override is given) — pass the fork source directly instead of
  // pre-cloning here, or every fork agent pays for two full cache clones
  // (≤25 MB each) and only one is ever cleared.
  const agentReadFileState =
    forkContextMessages !== undefined
      ? toolUseContext.readFileState
      : createFileStateCacheWithSizeLimit(READ_FILE_STATE_CACHE_SIZE)

  const [baseUserContext, baseSystemContext] = await Promise.all([
    override?.userContext ?? getUserContext(),
    override?.systemContext ?? getSystemContext(),
  ])

  // Read-only agents (Explore, Plan) don't act on commit/PR/lint rules from
  // CLAUDE.md — the main agent has full context and interprets their output.
  // Dropping the CLAUDE.md section here saves ~5-15 Gtok/week across 34M+ Explore spawns.
  // Explicit override.userContext from callers is preserved untouched.
  const shouldOmitClaudeMd =
    agentDefinition.omitClaudeMd && !override?.userContext
  const resolvedUserContext = shouldOmitClaudeMd
    ? Object.fromEntries(
        Object.entries(baseUserContext).filter(
          ([key]) => !isMemoryFilePath(key),
        ),
      )
    : baseUserContext

  // Explore/Plan are read-only search agents — the parent-session-start
  // gitStatus (up to 40KB, explicitly labeled stale) is dead weight. If they
  // need git info they run `git status` themselves and get fresh data.
  // Saves ~1-3 Gtok/week fleet-wide.
  const { gitStatus: _omittedGitStatus, ...systemContextNoGit } =
    baseSystemContext
  const resolvedSystemContext =
    agentDefinition.agentType === 'Explore' ||
    agentDefinition.agentType === 'Plan'
      ? systemContextNoGit
      : baseSystemContext

  // Override permission mode if agent defines one
  // However, don't override if parent is in bypassPermissions or acceptEdits mode - those should always take precedence
  // For async agents, also set shouldAvoidPermissionPrompts since they can't show UI
  const agentPermissionMode = agentDefinition.permissionMode
  const agentGetAppState = () => {
    const state = toolUseContext.getAppState()
    let toolPermissionContext = state.toolPermissionContext

    // Subagents have full edit permission: Edit/Write asks auto-allow, sync
    // or async alike — a subagent's permission prompt has no reliably
    // available human (and the parent delegated expecting file edits).
    // Deny rules and classifier blocks are evaluated before this and win.
    if (!toolPermissionContext.subagentAutoApproveEdits) {
      toolPermissionContext = {
        ...toolPermissionContext,
        subagentAutoApproveEdits: true,
      }
    }

    // Override permission mode if agent defines one (unless parent is bypassPermissions, acceptEdits, or auto)
    if (
      agentPermissionMode &&
      state.toolPermissionContext.mode !== 'bypassPermissions' &&
      state.toolPermissionContext.mode !== 'acceptEdits' &&
      state.toolPermissionContext.mode !== 'auto'
    ) {
      toolPermissionContext = {
        ...toolPermissionContext,
        mode: agentPermissionMode,
      }
    }

    // Set flag to auto-deny prompts for agents that can't show UI
    // Use explicit canShowPermissionPrompts if provided, otherwise:
    //   - bubble mode: always show prompts (bubbles to parent terminal)
    //   - default: !isAsync (sync agents show prompts, async agents don't)
    const shouldAvoidPrompts =
      canShowPermissionPrompts !== undefined
        ? !canShowPermissionPrompts
        : agentPermissionMode === 'bubble'
          ? false
          : isAsync
    if (shouldAvoidPrompts) {
      toolPermissionContext = {
        ...toolPermissionContext,
        shouldAvoidPermissionPrompts: true,
        // No human can answer this agent's asks: rule-unobjected asks
        // auto-approve (deny/ask rules, plan mode and safety checks win).
        subagentAutoApproveAsks: true,
      }
    }

    // For background agents that can show prompts, await automated checks
    // (classifier, permission hooks) before showing the permission dialog.
    // Since these are background agents, waiting is fine — the user should
    // only be interrupted when automated checks can't resolve the permission.
    // This applies to bubble mode (always) and explicit canShowPermissionPrompts.
    if (isAsync && !shouldAvoidPrompts) {
      toolPermissionContext = {
        ...toolPermissionContext,
        awaitAutomatedChecksBeforeDialog: true,
      }
    }

    // Scope tool permissions: when allowedTools is provided, use them as session rules.
    // IMPORTANT: Preserve cliArg rules (from SDK's --allowedTools) since those are
    // explicit permissions from the structured consumer that should apply to all agents.
    // Only clear session-level rules from the parent to prevent unintended leakage.
    if (allowedTools !== undefined) {
      toolPermissionContext = {
        ...toolPermissionContext,
        alwaysAllowRules: {
          // Preserve SDK-level permissions from --allowedTools
          cliArg: state.toolPermissionContext.alwaysAllowRules.cliArg,
          // Use the provided allowedTools as session-level permissions
          session: [...allowedTools],
        },
      }
    }

    if (toolPermissionContext === state.toolPermissionContext) {
      return state
    }
    return {
      ...state,
      toolPermissionContext,
    }
  }

  // Capability-gated tools were enabled when the parent assembled its pool,
  // against the parent's model. This agent may run a
  // different model, so re-check isEnabled() under the agent's own model —
  // getMainLoopModel() resolves to the scoped model inside the scope.
  const modelCapableTools = runWithMainLoopModelScope(resolvedAgentModel, () =>
    availableTools.filter(tool => tool.isEnabled()),
  )

  const resolvedTools = [
    ...resolveAgentTools(agentDefinition, modelCapableTools, isAsync)
      .resolvedTools,
    // Subagent-only completion signal. Not registered in the global tool
    // pool (tools.ts) so main-thread sessions never see it — every runAgent
    // run is a subagent. Injected after the async-allowlist filter on
    // purpose: async agents need it most (nobody can wrap them up
    // interactively).
    FinishRunTool,
  ]

  const additionalWorkingDirectories = Array.from(
    appState.toolPermissionContext.additionalWorkingDirectories.keys(),
  )

  const baseAgentSystemPrompt = override?.systemPrompt
    ? override.systemPrompt
    : asSystemPrompt(
        await getAgentSystemPrompt(
          agentDefinition,
          toolUseContext,
          resolvedAgentModel,
          additionalWorkingDirectories,
          resolvedTools,
        ),
      )

  // Determine abortController:
  // - Override takes precedence
  // - Async agents get a new unlinked controller (runs independently)
  // - Sync agents share parent's controller
  // `let`: a user tool-interrupt re-arms mid-run (see rearmAfterToolInterrupt).
  let agentAbortController = override?.abortController
    ? override.abortController
    : isAsync
      ? new AbortController()
      : toolUseContext.abortController

  // Execute SubagentStart hooks and collect additional context
  const additionalContexts: string[] = []
  for await (const hookResult of executeSubagentStartHooks(
    agentId,
    agentDefinition.agentType,
    agentAbortController.signal,
  )) {
    if (
      hookResult.additionalContexts &&
      hookResult.additionalContexts.length > 0
    ) {
      additionalContexts.push(...hookResult.additionalContexts)
    }
  }

  // Add SubagentStart hook context as a user message (consistent with SessionStart/UserPromptSubmit)
  if (additionalContexts.length > 0) {
    const contextMessage = createAttachmentMessage({
      type: 'hook_additional_context',
      content: additionalContexts,
      hookName: 'SubagentStart',
      toolUseID: randomUUID(),
      hookEvent: 'SubagentStart',
    })
    initialMessages.push(contextMessage)
  }

  // Register agent's frontmatter hooks (scoped to agent lifecycle)
  // Pass isAgent=true to convert Stop hooks to SubagentStop (since subagents trigger SubagentStop)
  if (agentDefinition.hooks) {
    registerFrontmatterHooks(
      rootSetAppState,
      agentId,
      agentDefinition.hooks,
      `agent '${agentDefinition.agentType}'`,
      true, // isAgent - converts Stop to SubagentStop
    )
  }

  // Preload skills from agent frontmatter
  const skillsToPreload = agentDefinition.skills ?? []
  if (skillsToPreload.length > 0) {
    const allSkills = await getSkillToolCommands(getProjectRoot())

    // Filter valid skills and warn about missing ones
    const validSkills: Array<{
      skillName: string
      skill: (typeof allSkills)[0] & { type: 'prompt' }
    }> = []

    for (const skillName of skillsToPreload) {
      // Resolve the skill name, trying multiple strategies:
      // 1. Exact match (hasCommand checks name, userFacingName, aliases)
      // 2. Fully-qualified with agent's plugin prefix (e.g., "my-skill" → "plugin:my-skill")
      // 3. Suffix match on ":skillName" for plugin-namespaced skills
      const resolvedName = resolveSkillName(
        skillName,
        allSkills,
        agentDefinition,
      )
      if (!resolvedName) {
        logForDebugging(
          `[Agent: ${agentDefinition.agentType}] Warning: Skill '${skillName}' specified in frontmatter was not found`,
          { level: 'warn' },
        )
        continue
      }

      const skill = getCommand(resolvedName, allSkills)
      if (skill.type !== 'prompt') {
        logForDebugging(
          `[Agent: ${agentDefinition.agentType}] Warning: Skill '${skillName}' is not a prompt-based skill`,
          { level: 'warn' },
        )
        continue
      }
      validSkills.push({ skillName, skill })
    }

    // Load all skill contents concurrently and add to initial messages
    const loaded = await Promise.all(
      validSkills.map(async ({ skillName, skill }) => ({
        skillName,
        skill,
        content: await skill.getPromptForCommand('', toolUseContext),
      })),
    )
    for (const { skillName, skill, content } of loaded) {
      logForDebugging(
        `[Agent: ${agentDefinition.agentType}] Preloaded skill '${skillName}'`,
      )

      // Add command-message metadata so the UI shows which skill is loading
      const metadata = formatSkillLoadingMetadata(
        skillName,
        skill.progressMessage,
      )

      initialMessages.push(
        createUserMessage({
          content: [{ type: 'text', text: metadata }, ...content],
          isMeta: true,
        }),
      )
    }
  }

  // Initialize agent-specific MCP servers (additive to parent's servers)
  const {
    clients: mergedMcpClients,
    tools: agentMcpTools,
    cleanup: mcpCleanup,
  } = await initializeAgentMcpServers(
    agentDefinition,
    toolUseContext.options.mcpClients,
  )

  // Merge agent MCP tools with resolved agent tools, deduplicating by name.
  // resolvedTools is already deduplicated (see resolveAgentTools), so skip
  // the spread + uniqBy overhead when there are no agent-specific MCP tools.
  const allTools =
    agentMcpTools.length > 0
      ? uniqBy([...resolvedTools, ...agentMcpTools], 'name')
      : resolvedTools

  // MCP server instructions arrive as a turn-0 delta attachment (below),
  // not in the system prompt: the agent's query runs the same attachment
  // pipeline as the main thread, so a prompt append would be duplicated by
  // the pipeline's own first announce. Seeding the attachment keeps both
  // copies — there's exactly one.
  const agentSystemPrompt = asSystemPrompt(baseAgentSystemPrompt)

  // Build agent-specific options
  const agentOptions: ToolUseContext['options'] = {
    isNonInteractiveSession: isAsync
      ? true
      : (toolUseContext.options.isNonInteractiveSession ?? false),
    appendSystemPrompt: toolUseContext.options.appendSystemPrompt,
    tools: allTools,
    commands: [],
    debug: toolUseContext.options.debug,
    verbose: toolUseContext.options.verbose,
    mainLoopModel: resolvedAgentModel,
    thinkingConfig: toolUseContext.options.thinkingConfig,
    mcpClients: mergedMcpClients,
    mcpResources: toolUseContext.options.mcpResources,
    agentDefinitions: toolUseContext.options.agentDefinitions,
  }

  // Create subagent context using shared helper
  // - Sync agents share setAppState, setResponseLength, abortController with parent
  // - Async agents are fully isolated (but with explicit unlinked abortController)
  const agentToolUseContext = createSubagentContext(toolUseContext, {
    options: agentOptions,
    agentId,
    agentType: agentDefinition.agentType,
    messages: initialMessages,
    readFileState: agentReadFileState,
    abortController: agentAbortController,
    getAppState: agentGetAppState,
    // Sync agents share these callbacks with parent
    shareSetAppState: !isAsync,
    shareSetResponseLength: true, // Both sync and async contribute to response metrics
    criticalSystemReminder_EXPERIMENTAL:
      agentDefinition.criticalSystemReminder_EXPERIMENTAL,
    contentReplacementState,
    effortOverride:
      agentDefinition.effort !== undefined
        ? parseEffortValue(agentDefinition.effort)
        : undefined,
  })

  // Every subagent's transcript is viewable in the agent drill-down, and
  // the TUI renders tool results (Bash output above all) from the
  // structured toolUseResult field — without it the drill-down shows only
  // error strings (the error path never dropped the field). The field is
  // UI/persistence-side only; the API request builds from the
  // tool_result content blocks, so preserving it costs memory, not
  // context tokens.
  agentToolUseContext.preserveToolUseResults = true

  // Turn-0 git guidance seed: the worker's pipeline would announce it too,
  // but only with its first tool batch — too late to shape an opening
  // commit. Unscoped by fork status: the scan dedupes a fork that inherited
  // the parent's announcement. Context-group ordering (same in
  // attachments.ts and compact.ts re-announce): instructions before tools,
  // listings before guidance, guidance last.
  for (const attachment of getGitInstructionsAttachment(
    agentToolUseContext,
    initialMessages,
  )) {
    initialMessages.push(createAttachmentMessage(attachment))
  }

  // Turn-0 deferred built-ins seed (forks skip it: they inherit the parent
  // transcript, announcements included). Seeded ahead of the MCP
  // instructions to match the context-group ordering in attachments.ts and
  // compact.ts.
  if (forkContextMessages === undefined) {
    for (const attachment of await getDeferredToolsDeltaAttachment(
      agentToolUseContext,
      initialMessages,
    )) {
      initialMessages.push(createAttachmentMessage(attachment))
    }
  }

  // Turn-0 MCP instructions seed, unscoped by fork status: the delta scans
  // initialMessages, so a fork's inherited transcript already announces the
  // parent's servers and only agent-specific servers get announced here.
  for (const attachment of getMcpInstructionsDeltaAttachment(
    mergedMcpClients,
    allTools,
    initialMessages,
  )) {
    initialMessages.push(createAttachmentMessage(attachment))
  }

  if (forkContextMessages === undefined) {
    // Turn-0 MCP catalog seed: the worker sees the connected servers and
    // their schema file paths up front (before its first tool iteration).
    // The tool loop's own delta diffs against this snapshot and stays quiet.
    for (const attachment of await getMcpToolsDeltaAttachment(
      agentToolUseContext,
      initialMessages,
    )) {
      initialMessages.push(createAttachmentMessage(attachment))
    }
    // Turn-0 skill listing: the Skill tool is in the worker's pool, but the
    // listing normally only rides tool-loop attachments — after the first tool
    // batch, too late for the worker to *choose* a skill on its opening
    // completion, and never at all if it finishes without calling tools. The
    // main thread gets the listing from processUserInput; subagents have no
    // input-processing pass, so announce it here. sentSkillNames is keyed by
    // agentId, so the tool loop's own listing becomes a delta-only no-op.
    // Skipped for forks: they inherit the parent transcript, listing included.
    for (const attachment of await getSkillListingAttachments(
      agentToolUseContext,
    )) {
      initialMessages.push(createAttachmentMessage(attachment))
    }
  }

  // Turn-0 subagent run-mechanics seed (the session_guidance carrier,
  // agentId-gated — see getSubagentGuidanceAttachment): the worker's
  // pipeline would announce it too, but only with its first tool batch,
  // and an agent that opens with a background build and an immediate
  // FinishRun — the exact mistake this guidance exists for — must see it
  // before that. The scan dedupes the pipeline's copy; a fork that
  // inherited the parent's main-thread guidance announces the
  // replacement. Rides LAST in the seed (context-group ordering): with the
  // session-context insert it is the final injection before the task prompt.
  for (const attachment of getSubagentGuidanceAttachment(
    agentToolUseContext,
    initialMessages,
  )) {
    initialMessages.push(createAttachmentMessage(attachment))
  }

  if (onCompactProgress) {
    agentToolUseContext.onCompactProgress = onCompactProgress
  }

  // Expose cache-safe params for background summarization (prompt cache sharing)
  if (onCacheSafeParams) {
    onCacheSafeParams({
      systemPrompt: agentSystemPrompt,
      userContext: resolvedUserContext,
      systemContext: resolvedSystemContext,
      toolUseContext: agentToolUseContext,
      forkContextMessages: initialMessages,
    })
  }

  // Record initial messages before the query loop starts, plus the agentType
  // so resume can route correctly when subagent_type is omitted. Both writes
  // are fire-and-forget — persistence failure shouldn't block the agent.
  void recordSidechainTranscript(initialMessages, agentId).catch(_err =>
    logForDebugging(`Failed to record sidechain transcript: ${_err}`),
  )
  // Spawner for the parent link; explicit param wins (resume keeps the
  // original parent even when the resumer differs), otherwise it's the
  // invoking context of this run. Absent = spawned by the main session.
  const resolvedParentAgentId = parentAgentId ?? toolUseContext.agentId
  void writeAgentMetadata(agentId, {
    agentType: agentDefinition.agentType,
    ...(worktreePath && { worktreePath }),
    ...(description && { description }),
    ...(resolvedParentAgentId && { parentAgentId: resolvedParentAgentId }),
  }).catch(_err => logForDebugging(`Failed to write agent metadata: ${_err}`))

  // Track the last recorded message UUID for parent chain continuity. Derived
  // from the same isLoggableMessage filter that recordSidechainTranscript
  // applies, so the hint never points at a row that stayed memory-only
  // (pointing the next write's parent at such a row would break the on-disk
  // chain right after the seed block).
  let lastRecordedUuid: UUID | null = getLastLoggedMessageUuid(initialMessages)

  // Anchor for thinkingDurationMs stamping, mirroring handleMessageFromStream
  // (leader path). Set at reasoning content_block_start, consumed at assistant;
  // the authoritative duration is finalized at that block's content_block_stop.
  let thinkingStartedAt: number | null = null
  let thinkingBlockIndex: number | null = null
  let thinkingDurationMs: number | undefined

  logForDebugging(
    `[Agent: ${agentDefinition.agentType}] Starting query | model=${resolvedAgentModel ?? 'default'} initialMessages=${initialMessages.length} systemPromptChars=${agentSystemPrompt.length} tools=${allTools.length}`,
  )

  // Implicit-completion model: a DELIBERATE text-only end (assistant
  // message with no tool calls whose final turn carries text — see
  // implicitEndIsDeliberate) with the queue drained and no owned running
  // background tasks COMPLETES the run — the final text is the delivered
  // result, which is what models are trained to do. A truncated/empty end
  // gets one recovery nudge, then a truthful stop (never a stale mid-run
  // text as the result). With owned tasks running, the first implicit end
  // gets one reminder round and further ones park between rounds until a
  // task signals (see agentPark.ts for wake sources and backoff).
  // FinishRun remains the explicit early exit: it ends the run
  // immediately and abandons (kills) the tasks the agent still owns.
  const runMessages: Message[] = []
  // `turnsUsed` carries the maxTurns budget across re-entries — query counts
  // turns per call, so a fresh budget per round would multiply the cap.
  const totalMaxTurns = maxTurns ?? agentDefinition.maxTurns
  let turnsUsed = 0
  // Gated FinishRun calls with owned tasks in a row (see resolveFinishRunOwnedTasksGate
  // for the strike semantics). A round that did work resets it to 1.
  let finishRunOwnedTaskStrikes = 0
  // Set once per run (first implicit-end reminder or FinishRun gate) and
  // deliberately never cleared: a park wake already proves the model chose
  // to wait, so re-arming the reminder on every wake would nag a parked
  // waiter back into polling (the rope-bench busy-wait).
  let remindedAboutOwnedTasks = false
  let parkIdleMs = PARK_INITIAL_IDLE_MS
  // Consecutive truncated/empty implicit ends without intervening tool work
  // (see implicitEndIsDeliberate). Beyond MAX_TRUNCATED_END_NUDGES the run
  // stops with the truthful ended_without_final_message reason instead of
  // delivering a stale mid-run text as its result.
  let consecutiveTruncatedEnds = 0
  let truncatedEndNudgesDelivered = 0
  // Set at the true-completion break sites (FinishRun honored, implicit
  // completion) — the gate for the relocated SubagentStop hooks below.
  let fireStopHooks = false
  // The generator's return value (AgentRunOutcome): empty on normal ends.
  const runOutcome: AgentRunOutcome = {}
  // Reminders ride the conversation (runMessages → next round's API input)
  // but must also surface: yielded into the stream (drill-down/task views
  // pick them up via the consumers) and recorded to the sidechain
  // transcript. An outbox is needed because pushReminder runs between
  // rounds and a closure can't yield — reminders queue here and drain at
  // the top of the next loop pass.
  const reminderOutbox: UserMessage[] = []
  const pushReminder = (content: string) => {
    const reminder = createUserMessage({ content, isMeta: true })
    runMessages.push(reminder)
    reminderOutbox.push(reminder)
  }

  // Carriers that must never enter the carried context (see the module-scope
  // NON_CARRIED_ATTACHMENT_TYPES). Everything else yielded or drained below
  // — task notifications, task statuses, the stateless-scan carriers — is
  // both recorded and carried.
  //
  // Record an attachment message to the sidechain transcript and carry it
  // into the next round's context (runMessages → next round's API input) —
  // query() owns an attachment only for the round it built, so without this
  // the model's own completion notifications evaporate at every round
  // boundary and post-compact carriers re-announced in full on every round.
  // The await resolves at write-enqueue; the per-file FIFO drain keeps the
  // on-disk chain ordered after it.
  const recordAndCarryAttachment = async (
    message: AttachmentMessage,
  ): Promise<void> => {
    if (NON_CARRIED_ATTACHMENT_TYPES.has(message.attachment.type)) return
    await recordSidechainTranscript([message], agentId, lastRecordedUuid).catch(
      err => logForDebugging(`Failed to record sidechain transcript: ${err}`),
    )
    lastRecordedUuid = message.uuid
    runMessages.push(message)
  }

  // Park-wake and the implicit-end handler share the queue drain: dequeue
  // every command addressed to this agent (task notifications, and prompts
  // queued from its own transcript view) and carry each into the next round.
  const drainAgentAddressedCommands = async (): Promise<void> => {
    const attachments = await getQueuedCommandAttachments(
      dequeueAllMatching(cmd => isAgentAddressedCommand(cmd, agentId)),
    )
    for (const attachment of attachments) {
      await recordAndCarryAttachment(createAttachmentMessage(attachment))
    }
  }

  // A user tool-interrupt (Esc in the drill-down) spends the run's abort
  // controller — every holder of its signal stays aborted forever, so the
  // run could never round again. Re-arm with a fresh unlinked controller
  // (async agents' own; the interrupt reason is agentId-addressed, so a sync
  // child sharing its parent's controller never takes this path) and push
  // it onto the task entry so the drill-down Esc, panel 'x' and kill-all
  // keep aborting the LIVE controller.
  const rearmAfterToolInterrupt = () => {
    agentAbortController = new AbortController()
    agentToolUseContext.abortController = agentAbortController
    setAgentAbortController(agentId, agentAbortController, rootSetAppState)
  }

  // Park the run between rounds (owned background tasks, or a user
  // tool-interrupt awaiting steering) until a wake signal arrives. Sets the
  // task's parked flag around the wait — the drill-down Esc handler reads
  // it to know the run has no in-flight tool to interrupt. Returns 'abort'
  // when the (current) controller aborted — a kill; every other wake ends
  // parked and hands the next round whatever woke it: notification
  // payloads, queued drill-down/SendMessage traffic, or on idle a reminder
  // round (backstop so an abandoned park still converges to a result).
  const parkAndAwaitWake = async (): Promise<'abort' | 'woken'> => {
    setAgentParked(agentId, true, rootSetAppState)
    const wake = await parkUntilOwnedTaskSignal({
      agentId,
      idleMs: parkIdleMs,
      abortSignal: agentAbortController.signal,
      getPendingMessageCount: () =>
        getAgentPendingMessageCount(agentId, agentGetAppState),
    })
    setAgentParked(agentId, false, rootSetAppState)
    logForDebugging(`[Agent: ${agentDefinition.agentType}] Park wake: ${wake}`)
    if (wake === 'abort') return 'abort'
    if (wake === 'idle') {
      parkIdleMs = Math.min(parkIdleMs * 2, PARK_MAX_IDLE_MS)
      // Re-check ownership: a task may have exited without queueing a
      // notification during the idle window — remind about what is still
      // running, not the pre-park snapshot.
      const stillOwned = getRunningOwnedShellTasks(agentId, agentGetAppState)
      pushReminder(
        stillOwned.length > 0
          ? parkedWithTasksReminderText(stillOwned)
          : runNotEndedReminderText('tasksFinished'),
      )
      return 'woken'
    }
    // Meaningful signal. Deliver its payload into the next round directly:
    // the drain gate runs at tool-loop iteration END, so the freshly woken
    // request would otherwise carry nothing new — the notification that
    // woke the agent would only land in the round after, which never comes
    // if the model ends on an empty context.
    await drainAgentAddressedCommands()
    for (const attachment of getAgentPendingMessageAttachments(
      agentToolUseContext,
    )) {
      await recordAndCarryAttachment(createAttachmentMessage(attachment))
    }
    parkIdleMs = PARK_INITIAL_IDLE_MS
    return 'woken'
  }

  // Round-scoped user interrupt: the abort reason names this agent, which
  // is what distinguishes it from a kill (any other reason — default abort,
  // parent cancel cascading through a shared controller — still ends the
  // run below exactly as before).
  const wasToolInterrupted = () =>
    isAgentToolInterruptReason(agentAbortController.signal.reason, agentId)

  try {
    while (true) {
      // Drain queued reminders before the next round starts. Record before
      // yielding — disk-write-before-yield keeps the live view a suffix of
      // the on-disk chain (appendRetainedAgentMessage's contract) — so the
      // nudge lands in the sidechain transcript and the drill-down instead
      // of being invisible everywhere but the next API request.
      while (reminderOutbox.length > 0) {
        const reminder = reminderOutbox.shift()!
        await recordSidechainTranscript(
          [reminder],
          agentId,
          lastRecordedUuid,
        ).catch(err =>
          logForDebugging(`Failed to record sidechain transcript: ${err}`),
        )
        lastRecordedUuid = reminder.uuid
        yield reminder
      }
      // Between-rounds guard: an abort can land in the window the post-round
      // check below never sees (this iteration skipped it — e.g. a reminder
      // round). A kill ends the run; a tool-interrupt that reached this
      // window re-arms and parks like the post-round path does.
      if (agentAbortController.signal.aborted) {
        if (!wasToolInterrupted()) break
        rearmAfterToolInterrupt()
        if ((await parkAndAwaitWake()) === 'abort') break
        continue
      }
      const agentQuery = query({
        messages: [...initialMessages, ...runMessages],
        systemPrompt: agentSystemPrompt,
        userContext: resolvedUserContext,
        systemContext: resolvedSystemContext,
        canUseTool,
        toolUseContext: agentToolUseContext,
        querySource,
        maxTurns:
          totalMaxTurns === undefined
            ? undefined
            : Math.max(totalMaxTurns - turnsUsed, 1),
        skipStopHooks: true,
      })
      // Manual iteration instead of for-await so query's Terminal return —
      // WHY the round ended — is captured: the strict loop must separate a
      // genuine implicit end from end_turn, max_turns, aborts, hook stops,
      // and API errors, which all end the run like the old single-query
      // model.
      let terminal: Terminal | undefined
      let assistantTurnsThisRound = 0
      let lastAssistantIsApiError = false
      // Work signal for the truncated-end counter: a round that ran tools
      // before truncating deserves a fresh nudge (unlike
      // assistantTurnsThisRound > 1, this counts the one-tool-turn shape
      // whose empty follow-up call is itself the truncation).
      let roundHadToolUse = false
      while (true) {
        const next = await agentQuery.next()
        if (next.done) {
          terminal = next.value
          break
        }
        const message = next.value
        onQueryProgress?.()
        // Track thinking state from stream events. content_block carries the
        // DOMAIN block type ('reasoning'), not the wire type ('thinking').
        if (message.type === 'stream_request_start') {
          // Drop the previous request's completed thinking readout (mirrors the
          // leader path in handleMessageFromStream). A still-streaming block
          // carries over — it lands in this request's assistant message.
          onStreamingThinking?.(current =>
            current && !current.isStreaming ? null : current,
          )
        }
        if (message.type === 'stream_event') {
          if (message.event.type === 'content_block_start') {
            const isReasoning = isAnyReasoningBlock(message.event.content_block)
            if (isReasoning) {
              if (thinkingStartedAt === null) {
                thinkingStartedAt = Date.now()
              }
              const startedAt = thinkingStartedAt
              // Re-arm on each reasoning block; a second block extends the
              // same duration rather than starting an independent one.
              thinkingBlockIndex = message.event.index
              thinkingDurationMs = undefined
              onStreamingThinking?.(current =>
                current?.isStreaming
                  ? { ...current, durationMs: undefined }
                  : { thinking: '', isStreaming: true, startedAt },
              )
            }
          } else if (
            message.event.type === 'content_block_delta' &&
            message.event.delta.type === 'thinking_delta'
          ) {
            const deltaThinking =
              typeof message.event.delta.thinking === 'string'
                ? message.event.delta.thinking
                : ''
            if (deltaThinking) {
              onStreamingThinking?.(current =>
                current
                  ? { ...current, thinking: current.thinking + deltaThinking }
                  : null,
              )
            }
          } else if (message.event.type === 'content_block_stop') {
            // Record the authoritative thinking duration when the open
            // reasoning block stops (mirrors the leader path in
            // handleMessageFromStream). isStreaming stays true until the
            // assistant message lands.
            if (
              thinkingBlockIndex !== null &&
              message.event.index === thinkingBlockIndex &&
              thinkingStartedAt !== null
            ) {
              thinkingBlockIndex = null
              const stopAt = Date.now()
              const blockDurationMs = stopAt - thinkingStartedAt
              thinkingDurationMs = blockDurationMs
              onStreamingThinking?.(current =>
                current
                  ? {
                      ...current,
                      streamingEndedAt: stopAt,
                      durationMs: blockDurationMs,
                    }
                  : current,
              )
            }
          } else if (message.event.type === 'message_stop') {
            // A stopped reasoning block must not finalize against the next
            // request's block indices.
            thinkingBlockIndex = null
          }
        }
        // Forward subagent API request starts to parent's metrics display
        // so TTFT/OTPS update during subagent execution.
        if (
          message.type === 'stream_event' &&
          message.event.type === 'message_start' &&
          message.ttftMs != null
        ) {
          toolUseContext.pushApiMetricsEntry?.(message.ttftMs)
          continue
        }

        // Forward message_delta usage events to the caller so the subagent
        // progress tracker can pick up real usage from non-Anthropic providers
        // (which only emit final usage at message_delta, not message_start).
        // Don't record to transcript; the assistant message recorded later
        // already carries the same usage (claude.ts mutates message.usage).
        if (
          message.type === 'stream_event' &&
          message.event.type === 'message_delta' &&
          message.event.usage
        ) {
          yield message
          continue
        }

        // Attachment messages yielded by this round's query(): record and
        // carry every non-ephemeral one (recordAndCarryAttachment) so the
        // next round's context still holds it — query() built it into only
        // THIS round's request. The end_turn / max_turns signals ride the
        // Terminal return, not flags here.
        if (message.type === 'attachment') {
          if (message.attachment.type === 'max_turns_reached') {
            logForDebugging(
              `[Agent: ${agentDefinition.agentType}] Reached max turns limit (${message.attachment.maxTurns})`,
            )
          }
          await recordAndCarryAttachment(message)
          yield message
          continue
        }

        if (message.type === 'assistant' && thinkingStartedAt !== null) {
          // Prefer the duration recorded at content_block_stop; providers that
          // omit block-stop events fall back to message arrival.
          const durationMs =
            thinkingDurationMs ?? Date.now() - thinkingStartedAt
          thinkingStartedAt = null
          thinkingBlockIndex = null
          thinkingDurationMs = undefined
          if (
            message.message.content.some(
              block =>
                block.type === 'reasoning' ||
                block.type === 'redacted_reasoning',
            )
          ) {
            ;(message as Record<string, unknown>).thinkingDurationMs =
              durationMs
            onStreamingThinking?.(current =>
              current
                ? {
                    ...current,
                    isStreaming: false,
                    streamingEndedAt: Date.now(),
                    durationMs,
                  }
                : null,
            )
          }
        }

        if (isRecordableMessage(message)) {
          // Record only the new message with correct parent (O(1) per message)
          await recordSidechainTranscript(
            [message],
            agentId,
            lastRecordedUuid,
          ).catch(err =>
            logForDebugging(`Failed to record sidechain transcript: ${err}`),
          )
          if (message.type !== 'progress') {
            lastRecordedUuid = message.uuid
          }
          if (message.type === 'assistant') {
            assistantTurnsThisRound++
            lastAssistantIsApiError = message.isApiErrorMessage === true
            if (message.message.content.some(isRealToolUse)) {
              roundHadToolUse = true
            }
          }
          // Accumulate for strict-loop re-entry: the next round's query() is
          // seeded with these on top of the initial messages.
          runMessages.push(message)
          // The subagent's own compaction boundary: everything before it is
          // dead weight for future seeding (query() re-slices after the
          // boundary anyway), so drop the pre-compaction lifetime in place
          // and stop carrying initialMessages — a parked agent would
          // otherwise hold its entire history across compactions.
          if (isCompactBoundaryMessage(message)) {
            pruneMessagesToLastCompactBoundary(runMessages)
            initialMessages.length = 0
          }
          yield message
        }
      }

      turnsUsed += assistantTurnsThisRound

      // The round ended. A tool-interrupt addressed to THIS agent is
      // round-scoped, not run-death: query() already delivered the round's
      // synthetic messages (rejected tool_result + the interrupt marker),
      // so re-arm the spent controller and park awaiting the user's next
      // drill-down message or an owned-task notification. The run survives,
      // the parent is not notified, and owned background tasks keep running
      // (only run death kills them). Any other abort reason — a kill, or a
      // parent cancel cascading through a shared sync controller — falls
      // through to the run-death break below, unchanged.
      if (agentAbortController.signal.aborted && wasToolInterrupted()) {
        rearmAfterToolInterrupt()
        if ((await parkAndAwaitWake()) === 'abort') break
        continue
      }

      // Abort first, then non-implicit terminals —
      // max_turns, aborts, hook stops, and API errors all end the run like
      // the old single-query model. end_turn is handled by the gate below
      // (it may be converted to a reminder round); only a genuine implicit
      // end (completed, last assistant not an API error) continues into the
      // reminder handler after it.
      if (agentAbortController.signal.aborted) break

      if (terminal?.reason === 'end_turn') {
        // FinishRun while owning running tasks is gated like an implicit end:
        // models call FinishRun to "pause" for a build (two port agents ended
        // "I'll wait for the build to complete" via FinishRun and the finally
        // block killed their builds). First such call gets the reminder and
        // parks; a second consecutive no-work one is honored as deliberate
        // abandonment. Over budget or taskless, FinishRun always honors.
        const ownedTasks = getRunningOwnedShellTasks(agentId, agentGetAppState)
        const gate = resolveFinishRunOwnedTasksGate({
          ownedTaskCount: ownedTasks.length,
          strikes: finishRunOwnedTaskStrikes,
          roundDidWork: assistantTurnsThisRound > 1,
          overBudget: totalMaxTurns !== undefined && turnsUsed >= totalMaxTurns,
        })
        if (gate === 'honor') {
          fireStopHooks = true
          break
        }
        finishRunOwnedTaskStrikes =
          assistantTurnsThisRound > 1 ? 1 : finishRunOwnedTaskStrikes + 1
        // Share the flag with the implicit-end path so a later implicit end
        // over the same tasks parks directly instead of re-reminding.
        remindedAboutOwnedTasks = true
        pushReminder(
          parkedWithTasksReminderText(ownedTasks, { finishRunGated: true }),
        )
        continue
      }

      const implicitEnd =
        terminal?.reason === 'completed' && !lastAssistantIsApiError
      if (!implicitEnd) break

      const overBudget =
        totalMaxTurns !== undefined && turnsUsed >= totalMaxTurns

      // A truncated or empty end is NOT a completion. terminal.reason
      // 'completed' only says the last turn carried no tool calls, and
      // stop_reason cannot referee (providers exist that write null on
      // healthy ends) — the shape of the tail decides
      // (implicitEndIsDeliberate). A live session showed streams cut
      // mid-generation completing runs and delivering stale mid-run text
      // as the result. One recovery nudge; a second consecutive
      // truncated end, or an exhausted budget, stops the run truthfully.
      if (!implicitEndIsDeliberate(initialMessages, runMessages)) {
        // A truncation after real tool work is a fresh truncation — it
        // deserves a fresh nudge, not the backstop. The per-run cap keeps
        // an agent without a turns budget (work between truncations resets
        // the consecutive count) from nudging forever.
        if (roundHadToolUse) consecutiveTruncatedEnds = 0
        consecutiveTruncatedEnds++
        truncatedEndNudgesDelivered++
        if (
          overBudget ||
          consecutiveTruncatedEnds > MAX_TRUNCATED_END_NUDGES ||
          truncatedEndNudgesDelivered > MAX_TRUNCATED_END_NUDGES
        ) {
          fireStopHooks = true
          runOutcome.errorReason = ENDED_WITHOUT_FINAL_MESSAGE
          break
        }
        pushReminder(runNotEndedReminderText('truncated'))
        continue
      }

      // The reminder rounds share one maxTurns budget with the work rounds.
      if (overBudget) break

      // A notification can land in the window between the last tool-loop
      // drain and this implicit end — query() returns 'completed' before
      // its own drain when the turn had no tool calls. Deliver it before
      // any reminder decision: an end over a just-finished task must not
      // remind while its result sits undrained, and an end while other
      // tasks still run must not remind before the finished one's payload
      // is in context. (dequeueAllMatching is a no-op on an empty queue.)
      if (someCommand(cmd => isAgentAddressedCommand(cmd, agentId))) {
        await drainAgentAddressedCommands()
        continue
      }

      const ownedTasks = getRunningOwnedShellTasks(agentId, agentGetAppState)
      if (ownedTasks.length === 0) {
        // Implicit completion: a text-only end with the queue drained and
        // nothing running — the model's final text IS the run's result.
        fireStopHooks = true
        break
      }

      if (!remindedAboutOwnedTasks) {
        // The first implicit end with owned tasks never parks silently —
        // the model must consciously choose to wait.
        remindedAboutOwnedTasks = true
        pushReminder(parkedWithTasksReminderText(ownedTasks))
        continue
      }

      if ((await parkAndAwaitWake()) === 'abort') break
      continue
    }

    if (agentAbortController.signal.aborted) {
      throw new AbortError()
    }

    // SubagentStop hooks, relocated here from query's per-round stop-hook
    // path (skipStopHooks above): firing per-round would mean once per
    // reminder round. They fire once at true completion — FinishRun honored
    // or implicit completion. maxTurns and abort never fire them. Blocking
    // results are ignored: the agent explicitly ended its run.
    if (fireStopHooks) {
      void (async () => {
        try {
          const permissionMode = agentGetAppState().toolPermissionContext.mode
          for await (const _result of executeStopHooks(
            permissionMode,
            agentAbortController.signal,
            undefined,
            false,
            agentId,
            agentToolUseContext,
            [...initialMessages, ...runMessages],
            agentDefinition.agentType,
          )) {
            // Results are deliberately dropped: the agent's run is over,
            // so nothing downstream can consume hook progress.
          }
        } catch (err) {
          logForDebugging(
            `[Agent: ${agentDefinition.agentType}] SubagentStop hooks failed: ${err}`,
          )
        }
      })()
    }

    // Run callback if provided (only built-in agents have callbacks)
    if (isBuiltInAgent(agentDefinition) && agentDefinition.callback) {
      agentDefinition.callback()
    }

    return runOutcome
  } finally {
    // Clean up agent-specific MCP servers (runs on normal completion, abort, or error)
    await mcpCleanup()
    // Clean up agent's session hooks
    if (agentDefinition.hooks) {
      clearSessionHooks(rootSetAppState, agentId)
    }
    // Clean up prompt cache tracking state for this agent
    cleanupAgentTracking(agentId)
    // Release cloned file state cache memory
    agentToolUseContext.readFileState.clear()
    initialMessages.length = 0
    // Release perfetto agent registry entry
    unregisterPerfettoAgent(agentId)
    // Release transcript subdir mapping
    clearAgentTranscriptSubdir(agentId)
    // Kill any background bash tasks this agent spawned. Without this, a
    // `run_in_background` shell loop (e.g. test fixture fake-logs.sh) outlives
    // the agent as a PPID=1 zombie once the main session eventually exits.
    killShellTasksForAgent(agentId, toolUseContext.getAppState, rootSetAppState)
    // Remove any task files the subagent may have created in its isolated list
    await cleanupSubagentTaskList(agentId)
    /* eslint-enable @typescript-eslint/no-require-imports */
  }
}

/**
 * Filters out assistant messages with incomplete tool calls (tool uses without results).
 * This prevents API errors when sending messages with orphaned tool calls.
 */
export function filterIncompleteToolCalls(messages: Message[]): Message[] {
  // Build a set of tool use IDs that have results
  const toolUseIdsWithResults = new Set<string>()

  for (const message of messages) {
    if (message?.type === 'user') {
      const userMessage = message as UserMessage
      const content = userMessage.message.content
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === 'tool_result' && block.tool_use_id) {
            toolUseIdsWithResults.add(block.tool_use_id)
          }
        }
      }
    }
  }

  // Filter out assistant messages that contain tool calls without results
  return messages.filter(message => {
    if (message?.type === 'assistant') {
      const assistantMessage = message as AssistantMessage
      const content = assistantMessage.message.content
      if (Array.isArray(content)) {
        // Check if this assistant message has any tool uses without results
        const hasIncompleteToolCall = content.some(
          block =>
            block.type === 'tool_use' &&
            block.id &&
            !toolUseIdsWithResults.has(block.id),
        )
        // Exclude messages with incomplete tool calls
        return !hasIncompleteToolCall
      }
    }
    // Keep all non-assistant messages and assistant messages without tool calls
    return true
  })
}

async function getAgentSystemPrompt(
  agentDefinition: AgentDefinition,
  toolUseContext: Pick<ToolUseContext, 'options'>,
  resolvedAgentModel: string,
  additionalWorkingDirectories: string[],
  resolvedTools: readonly Tool[],
): Promise<string[]> {
  try {
    const agentPrompt = agentDefinition.getSystemPrompt({ toolUseContext })
    const prompts = [agentPrompt]

    return await enhanceSystemPromptWithEnvDetails(
      prompts,
      resolvedAgentModel,
      additionalWorkingDirectories,
    )
  } catch (_error) {
    return enhanceSystemPromptWithEnvDetails(
      [DEFAULT_AGENT_PROMPT],
      resolvedAgentModel,
      additionalWorkingDirectories,
    )
  }
}

/**
 * Resolve a skill name from agent frontmatter to a registered command name.
 *
 * Plugin skills are registered with namespaced names (e.g., "my-plugin:my-skill")
 * but agents reference them with bare names (e.g., "my-skill"). This function
 * tries multiple resolution strategies:
 *
 * 1. Exact match via hasCommand (name, userFacingName, aliases)
 * 2. Prefix with agent's plugin name (e.g., "my-skill" → "my-plugin:my-skill")
 * 3. Suffix match — find any command whose name ends with ":skillName"
 */
function resolveSkillName(
  skillName: string,
  allSkills: Command[],
  agentDefinition: AgentDefinition,
): string | null {
  // 1. Direct match
  if (hasCommand(skillName, allSkills)) {
    return skillName
  }

  // 2. Try prefixing with the agent's plugin name
  // Plugin agents have agentType like "pluginName:agentName"
  const pluginPrefix = agentDefinition.agentType.split(':')[0]
  if (pluginPrefix) {
    const qualifiedName = `${pluginPrefix}:${skillName}`
    if (hasCommand(qualifiedName, allSkills)) {
      return qualifiedName
    }
  }

  // 3. Suffix match — find a skill whose name ends with ":skillName"
  const suffix = `:${skillName}`
  const match = allSkills.find(cmd => cmd.name.endsWith(suffix))
  if (match) {
    return match.name
  }

  return null
}
