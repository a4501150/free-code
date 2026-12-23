/**
 * The statusline payload, framework-free.
 *
 * The producer half of the statusline command contract: gate
 * (`statusLineShouldDisplay`) and payload builder
 * (`buildStatusLineCommandInput`) live apart from the React component so the
 * exact JSON a user's script reads on stdin is built without React.
 *
 * Every accessor it reads is session-scoped bootstrap/cost state, so call it
 * inside the owning session's scope (`runInSessionScope`) when more than one
 * session lives in the process.
 */
import {
  getAssistantActive,
  getMainThreadAgentType,
  getOriginalCwd,
  getSessionId,
} from '../bootstrap/state.js'
import {
  getTotalAPIDuration,
  getTotalCacheCreationInputTokens,
  getTotalCacheReadInputTokens,
  getTotalCost,
  getTotalDuration,
  getTotalInputTokens,
  getTotalLinesAdded,
  getTotalLinesRemoved,
  getTotalOutputTokens,
} from '../cost-tracker.js'
import type { ReadonlySettings } from '../hooks/useSettings.js'
import { getRawUtilization } from '../services/claudeAiLimits.js'
import type { Message } from '../types/message.js'
import type { StatusLineCommandInput } from '../types/statusLine.js'
import type { VimMode } from '../types/textInputTypes.js'
import {
  calculateContextPercentages,
  getContextTokensFromUsage,
  getContextWindowForModel,
} from '../utils/context.js'
import { getCwd } from '../utils/cwd.js'
import { createBaseHookInput } from '../utils/hooks.js'
import {
  getLastAssistantMessage,
  getMessagesAfterCompactBoundary,
} from '../utils/messages.js'
import { type ModelName, renderModelName } from '../utils/model/model.js'
import { getCurrentSessionTitle } from '../utils/sessionStorage.js'
import {
  getDisplayedEffortLevel,
  modelSupportsEffort,
} from '../utils/effort.js'
import { getCurrentUsage } from '../utils/tokens.js'
import { getCurrentWorktreeSession } from '../utils/worktree.js'
import { isVimModeEnabled } from '../components/PromptInput/utils.js'

export function statusLineShouldDisplay(
  settings?: ReadonlySettings | null,
): boolean {
  // Assistant mode: statusline fields (model, cwd) reflect the REPL/daemon
  // process, not what the agent child is actually running. Hide it.
  if (getAssistantActive()) return false
  const statusLine = settings?.statusLine
  if (statusLine) return statusLine.type !== 'off'
  // No user config: the embedded default script runs, unless hooks are disabled.
  return settings?.disableAllHooks !== true
}

export function buildStatusLineCommandInput(
  messages: Message[],
  addedDirs: string[],
  mainLoopModel: ModelName,
  vimMode?: VimMode,
): StatusLineCommandInput {
  const agentType = getMainThreadAgentType()
  const worktreeSession = getCurrentWorktreeSession()
  // Pre-compact messages stay in the transcript for display; the live context
  // starts at the last compact boundary.
  const activeMessages = getMessagesAfterCompactBoundary(messages)
  const currentUsage = getCurrentUsage(activeMessages)
  const contextWindowSize = getContextWindowForModel(mainLoopModel)
  const contextPercentages = calculateContextPercentages(
    currentUsage,
    contextWindowSize,
  )

  const sessionId = getSessionId()
  const sessionName = getCurrentSessionTitle(sessionId)
  const rawUtil = getRawUtilization()
  const rateLimits: StatusLineCommandInput['rate_limits'] = {
    ...(rawUtil.five_hour && {
      five_hour: {
        used_percentage: rawUtil.five_hour.utilization * 100,
        resets_at: rawUtil.five_hour.resets_at,
      },
    }),
    ...(rawUtil.seven_day && {
      seven_day: {
        used_percentage: rawUtil.seven_day.utilization * 100,
        resets_at: rawUtil.seven_day.resets_at,
      },
    }),
  }
  return {
    ...createBaseHookInput(),
    ...(sessionName && { session_name: sessionName }),
    model: {
      id: mainLoopModel,
      display_name: renderModelName(mainLoopModel),
      ...(modelSupportsEffort(mainLoopModel) && {
        effort: getDisplayedEffortLevel(mainLoopModel),
      }),
    },
    workspace: {
      current_dir: getCwd(),
      project_dir: getOriginalCwd(),
      added_dirs: addedDirs,
    },
    version: MACRO.VERSION,
    cost: {
      total_cost_usd: getTotalCost(),
      total_duration_ms: getTotalDuration(),
      total_api_duration_ms: getTotalAPIDuration(),
      total_lines_added: getTotalLinesAdded(),
      total_lines_removed: getTotalLinesRemoved(),
    },
    context_window: {
      total_input_tokens: getTotalInputTokens(),
      total_output_tokens: getTotalOutputTokens(),
      total_cache_creation_input_tokens: getTotalCacheCreationInputTokens(),
      total_cache_read_input_tokens: getTotalCacheReadInputTokens(),
      context_window_size: contextWindowSize,
      current_usage: currentUsage,
      // Exact sum of current_usage; scripts must not back-compute tokens
      // from used_percentage (rounded to window/100, e.g. 5k steps at 500k).
      used_tokens: currentUsage ? getContextTokensFromUsage(currentUsage) : 0,
      used_percentage: contextPercentages.used,
      remaining_percentage: contextPercentages.remaining,
    },
    ...(currentUsage && {
      last_usage: {
        input_tokens: currentUsage.input_tokens,
        output_tokens: currentUsage.output_tokens,
        cache_creation_input_tokens: currentUsage.cache_creation_input_tokens,
        cache_read_input_tokens: currentUsage.cache_read_input_tokens,
      },
    }),
    ...((rateLimits.five_hour || rateLimits.seven_day) && {
      rate_limits: rateLimits,
    }),
    ...(isVimModeEnabled() && {
      vim: {
        mode: vimMode ?? 'INSERT',
      },
    }),
    ...(agentType && {
      agent: {
        name: agentType,
      },
    }),
    ...(worktreeSession && {
      worktree: {
        name: worktreeSession.worktreeName,
        path: worktreeSession.worktreePath,
        branch: worktreeSession.worktreeBranch,
        original_cwd: worktreeSession.originalCwd,
        original_branch: worktreeSession.originalBranch,
      },
    }),
  }
}

/** Re-render trigger for the component: a new assistant message schedules an update. */
export function getLastAssistantMessageId(messages: Message[]): string | null {
  return getLastAssistantMessage(messages)?.uuid ?? null
}
