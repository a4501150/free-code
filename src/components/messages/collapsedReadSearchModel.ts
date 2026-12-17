import type {
  CollapsedReadSearchGroup,
  NormalizedAssistantMessage,
  NormalizedMessage,
  ProgressMessage,
} from '../../types/message.js'
import type { Tools } from '../../Tool.js'
import { uniq } from '../../utils/array.js'
import {
  type CollapsedCategory,
  getPendingCollapsedCategories,
} from '../../utils/collapseReadSearch.js'
import { getDisplayPath } from '../../utils/file.js'
import { formatDuration } from '../../utils/format.js'

export type CollapsedGroupCounts = {
  searchCount: number
  readCount: number
  listCount: number
  mcpCallCount: number
  bashCount: number
  gitOpBashCount: number
  taskCreateCount: number
  taskUpdateCount: number
  taskListCount: number
}

export function getCollapsedGroupCounts(
  message: CollapsedReadSearchGroup,
  maxCounts: {
    read: number
    search: number
    list: number
    mcp: number
    bash: number
    taskCreate: number
    taskUpdate: number
    taskList: number
  },
): CollapsedGroupCounts {
  const gitOpBashCount = message.gitOpBashCount ?? 0
  return {
    readCount: Math.max(maxCounts.read, message.readCount),
    searchCount: Math.max(maxCounts.search, message.searchCount),
    listCount: Math.max(maxCounts.list, message.listCount),
    mcpCallCount: Math.max(maxCounts.mcp, message.mcpCallCount ?? 0),
    // Subtract commands surfaced as "Committed …" / "Created PR …" so the
    // same command isn't counted twice.
    bashCount: Math.max(
      0,
      Math.max(maxCounts.bash, message.bashCount ?? 0) - gitOpBashCount,
    ),
    gitOpBashCount,
    taskCreateCount: Math.max(
      maxCounts.taskCreate,
      message.taskCreateCount ?? 0,
    ),
    taskUpdateCount: Math.max(
      maxCounts.taskUpdate,
      message.taskUpdateCount ?? 0,
    ),
    taskListCount: Math.max(maxCounts.taskList, message.taskListCount ?? 0),
  }
}

export function hasNonMemoryOps(counts: {
  searchCount: number
  readCount: number
  listCount: number
  mcpCallCount: number
  bashCount: number
  gitOpBashCount: number
  taskCreateCount: number
  taskListCount: number
  taskUpdateCount: number
}): boolean {
  return (
    counts.searchCount > 0 ||
    counts.readCount > 0 ||
    counts.listCount > 0 ||
    counts.mcpCallCount > 0 ||
    counts.bashCount > 0 ||
    counts.gitOpBashCount > 0 ||
    counts.taskCreateCount > 0 ||
    counts.taskListCount > 0 ||
    counts.taskUpdateCount > 0
  )
}

export function deriveCollapsedIncomingHint({
  message,
  isActiveGroup,
  toolUseIds,
  inProgressToolUseIDs,
  progressMessagesByToolUseID,
}: {
  message: CollapsedReadSearchGroup
  isActiveGroup: boolean | undefined
  toolUseIds: string[]
  inProgressToolUseIDs: Set<string>
  progressMessagesByToolUseID: Map<string, ProgressMessage[]>
}): string | undefined {
  let incomingHint = message.latestDisplayHint
  if (incomingHint === undefined) {
    const lastSearchRaw = message.searchArgs?.at(-1)
    const lastSearch =
      lastSearchRaw !== undefined ? `"${lastSearchRaw}"` : undefined
    const lastRead = message.readFilePaths?.at(-1)
    incomingHint =
      lastRead !== undefined ? getDisplayPath(lastRead) : lastSearch
  }

  // Active REPL calls emit repl_tool_call progress with the current inner
  // tool's name+input. Virtual messages don't arrive until REPL completes,
  // so this is the only source of a live hint during execution.
  if (isActiveGroup) {
    for (const id of toolUseIds) {
      if (!inProgressToolUseIDs.has(id)) continue
      const latest = progressMessagesByToolUseID.get(id)?.at(-1)?.data as
        | Record<string, unknown>
        | undefined
      if (latest?.type === 'repl_tool_call' && latest.phase === 'start') {
        const input = latest.toolInput as {
          command?: string
          pattern?: string
          file_path?: string
        }
        incomingHint =
          input.file_path ??
          (input.pattern ? `"${input.pattern}"` : undefined) ??
          input.command ??
          (latest.toolName as string | undefined)
      }
    }
  }

  return incomingHint
}

// Find the slowest in-progress shell command in this group. BashTool yields
// progress every second but the collapsed renderer never showed it — long
// commands (npm install, tests) looked frozen. Shown after 2s so fast
// commands stay clean; the ticking counter reassures that slow ones aren't
// stuck.
export function deriveShellProgressSuffix({
  isActiveGroup,
  toolUseIds,
  inProgressToolUseIDs,
  progressMessagesByToolUseID,
}: {
  isActiveGroup: boolean | undefined
  toolUseIds: string[]
  inProgressToolUseIDs: Set<string>
  progressMessagesByToolUseID: Map<string, ProgressMessage[]>
}): string {
  if (!isActiveGroup) return ''
  let elapsed: number | undefined
  let lines = 0
  for (const id of toolUseIds) {
    if (!inProgressToolUseIDs.has(id)) continue
    const data = progressMessagesByToolUseID.get(id)?.at(-1)?.data
    if (
      data?.type !== 'bash_progress' &&
      data?.type !== 'powershell_progress'
    ) {
      continue
    }
    if (elapsed === undefined || data.elapsedTimeSeconds > elapsed) {
      elapsed = data.elapsedTimeSeconds
      lines = data.totalLines
    }
  }
  if (elapsed === undefined || elapsed < 2) return ''
  const time = formatDuration(elapsed * 1000)
  return lines > 0
    ? ` (${time} · ${lines} ${lines === 1 ? 'line' : 'lines'})`
    : ` (${time})`
}

export function getMcpServerLabel(
  mcpServerNames: string[] | undefined,
): string {
  return (
    mcpServerNames?.map(n => n.replace(/^claude\.ai /, '')).join(', ') || 'MCP'
  )
}

export function getVerboseToolUses(
  groupMessages: NormalizedMessage[],
): NormalizedAssistantMessage[] {
  const toolUses: NormalizedAssistantMessage[] = []
  for (const msg of groupMessages) {
    if (msg.type === 'assistant') {
      toolUses.push(msg)
    } else if ((msg as { type: string }).type === 'grouped_tool_use') {
      toolUses.push(
        ...(msg as unknown as { messages: NormalizedAssistantMessage[] })
          .messages,
      )
    }
  }
  return toolUses
}

export function getActiveCollapsedCategories({
  message,
  tools,
  resolvedToolUseIDs,
  isActiveGroup,
}: {
  message: CollapsedReadSearchGroup
  tools: Tools
  resolvedToolUseIDs: Set<string>
  isActiveGroup: boolean | undefined
}): (category: CollapsedCategory) => boolean {
  const pendingCategories = getPendingCollapsedCategories(
    message,
    tools,
    resolvedToolUseIDs,
  )
  return (category: CollapsedCategory): boolean =>
    isActiveGroup === true && pendingCategories.has(category)
}

export type CollapsedGitPart =
  | { kind: 'commits'; key: string; verb: string; shas: string[] }
  | { kind: 'push'; key: string; verb: string; branches: string[] }
  | { kind: 'branch'; key: string; verb: string; ref: string }
  | {
      kind: 'pr'
      key: string
      verb: string
      number: number
      url?: string
    }

export function getCollapsedGitParts(
  message: Pick<
    CollapsedReadSearchGroup,
    'commits' | 'pushes' | 'branches' | 'prs'
  >,
): CollapsedGitPart[] {
  const parts: CollapsedGitPart[] = []
  if (message.commits?.length) {
    const byKind = {
      committed: 'committed',
      amended: 'amended commit',
      'cherry-picked': 'cherry-picked',
    }
    for (const kind of ['committed', 'amended', 'cherry-picked'] as const) {
      const shas = message.commits.filter(c => c.kind === kind).map(c => c.sha)
      if (shas.length) {
        parts.push({ kind: 'commits', key: kind, verb: byKind[kind], shas })
      }
    }
  }
  if (message.pushes?.length) {
    const branches = uniq(message.pushes.map(p => p.branch))
    parts.push({ kind: 'push', key: 'push', verb: 'pushed to', branches })
  }
  if (message.branches?.length) {
    const byAction: Record<string, string> = {
      merged: 'merged',
      rebased: 'rebased onto',
    }
    for (const b of message.branches) {
      parts.push({
        kind: 'branch',
        key: `br-${b.action}-${b.ref}`,
        verb: byAction[b.action] ?? b.action,
        ref: b.ref,
      })
    }
  }
  if (message.prs?.length) {
    const verbs: Record<string, string> = {
      created: 'created',
      edited: 'edited',
      merged: 'merged',
      commented: 'commented on',
      closed: 'closed',
      ready: 'marked ready',
    }
    for (const pr of message.prs) {
      parts.push({
        kind: 'pr',
        key: `pr-${pr.action}-${pr.number}`,
        verb: verbs[pr.action] ?? pr.action,
        number: pr.number,
        url: pr.url,
      })
    }
  }
  return parts
}
