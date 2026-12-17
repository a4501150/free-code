import chalk from 'chalk'
import { getOriginalCwd, getSessionId } from '../bootstrap/state.js'
import type { LogOption } from '../types/logs.js'
import {
  collapseHomePath,
  formatLogMetadata,
  truncateToWidth,
} from '../utils/format.js'
import { getWorktreePaths } from '../utils/getWorktreePaths.js'
import { getBranch } from '../utils/git.js'
import { getLogDisplayTitle } from '../utils/log.js'
import {
  getFirstMeaningfulUserMessageTextContent,
  getSessionIdFromLog,
  isCustomTitleEnabled,
} from '../utils/sessionStorage.js'
import type { TreeNode } from './ui/TreeSelect.js'

export type LogTreeValue = { log: LogOption; indexInFiltered: number }
export type LogTreeNode = TreeNode<LogTreeValue>

export type LogSelectorAgenticSearchState =
  | { status: 'idle' }
  | { status: 'searching' }
  | { status: 'results'; results: LogOption[]; query: string }
  | { status: 'error'; message: string }

export type Snippet = { before: string; match: string; after: string }

// Width of prefixes that TreeSelect will add
const PARENT_PREFIX_WIDTH = 2 // '▼ ' or '▶ '
const CHILD_PREFIX_WIDTH = 4 // '  ▸ '

const SNIPPET_CONTEXT_CHARS = 50

export function normalizeAndTruncateToWidth(
  text: string,
  maxWidth: number,
): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return truncateToWidth(normalized, maxWidth)
}

export function formatSnippet(
  { before, match, after }: Snippet,
  highlightColor: (text: string) => string,
): string {
  return chalk.dim(before) + highlightColor(match) + chalk.dim(after)
}

export function extractSnippet(
  text: string,
  query: string,
  contextChars: number,
): Snippet | null {
  // Exact lookup: Fuse does fuzzy matching, so this may miss fuzzy matches.
  const matchIndex = text.toLowerCase().indexOf(query.toLowerCase())
  if (matchIndex === -1) return null

  const matchEnd = matchIndex + query.length
  const snippetStart = Math.max(0, matchIndex - contextChars)
  const snippetEnd = Math.min(text.length, matchEnd + contextChars)

  const beforeRaw = text.slice(snippetStart, matchIndex)
  const matchText = text.slice(matchIndex, matchEnd)
  const afterRaw = text.slice(matchEnd, snippetEnd)

  return {
    before:
      (snippetStart > 0 ? '…' : '') +
      beforeRaw.replace(/\s+/g, ' ').trimStart(),
    match: matchText.trim(),
    after:
      afterRaw.replace(/\s+/g, ' ').trimEnd() +
      (snippetEnd < text.length ? '…' : ''),
  }
}

export function buildLogLabel(
  log: LogOption,
  maxLabelWidth: number,
  options?: {
    isGroupHeader?: boolean
    isChild?: boolean
    forkCount?: number
  },
): string {
  const {
    isGroupHeader = false,
    isChild = false,
    forkCount = 0,
  } = options || {}

  // TreeSelect will add the prefix, so we just need to account for its width
  const prefixWidth =
    isGroupHeader && forkCount > 0
      ? PARENT_PREFIX_WIDTH
      : isChild
        ? CHILD_PREFIX_WIDTH
        : 0

  const sessionCountSuffix =
    isGroupHeader && forkCount > 0
      ? ` (+${forkCount} other ${forkCount === 1 ? 'session' : 'sessions'})`
      : ''

  const sidechainSuffix = log.isSidechain ? ' (sidechain)' : ''

  const maxSummaryWidth =
    maxLabelWidth -
    prefixWidth -
    sidechainSuffix.length -
    sessionCountSuffix.length
  const truncatedSummary = normalizeAndTruncateToWidth(
    getLogDisplayTitle(log),
    maxSummaryWidth,
  )
  return `${truncatedSummary}${sidechainSuffix}${sessionCountSuffix}`
}

export function buildLogMetadata(
  log: LogOption,
  options?: { isChild?: boolean; showProjectPath?: boolean },
): string {
  const { isChild = false, showProjectPath = false } = options || {}
  // Match the child prefix width for proper alignment
  const childPadding = isChild ? '    ' : '' // 4 spaces to match '  ▸ '
  const baseMetadata = formatLogMetadata(log)
  const projectSuffix =
    showProjectPath && log.projectPath
      ? ` · ${collapseHomePath(log.projectPath)}`
      : ''
  return childPadding + baseMetadata + projectSuffix
}

export async function loadHasMultipleWorktrees(cwd: string): Promise<boolean> {
  const paths = await getWorktreePaths(cwd)
  return paths.length > 1
}

export function getUniqueTags(logs: LogOption[]): string[] {
  const tags = new Set<string>()
  for (const log of logs) {
    if (log.tag) {
      tags.add(log.tag)
    }
  }
  return Array.from(tags).sort((a, b) => a.localeCompare(b))
}

export function getTagTabs(uniqueTags: string[]): string[] {
  return uniqueTags.length > 0 ? ['All', ...uniqueTags] : []
}

export function filterLogsForDisplay({
  logs,
  renameEnabled,
  tagFilter,
  branchFilterEnabled,
  currentBranch,
  hasMultipleWorktrees,
  showAllWorktrees,
  currentCwd,
}: {
  logs: LogOption[]
  renameEnabled: boolean
  tagFilter: string | undefined
  branchFilterEnabled: boolean
  currentBranch: string | null
  hasMultipleWorktrees: boolean
  showAllWorktrees: boolean
  currentCwd: string
}): LogOption[] {
  let filtered = logs
  if (renameEnabled) {
    filtered = logs.filter(log => {
      const currentSessionId = getSessionId()
      const logSessionId = getSessionIdFromLog(log)
      const isCurrentSession =
        currentSessionId && logSessionId === currentSessionId
      if (isCurrentSession) {
        return true
      }
      // Always show sessions with custom titles (e.g., loop mode sessions)
      if (log.customTitle) {
        return true
      }
      const fromMessages = getFirstMeaningfulUserMessageTextContent(
        log.messages,
      )
      if (fromMessages) {
        return true
      }
      // All logs reaching this component are enriched — include if
      // they have a prompt or custom title
      if (log.firstPrompt || log.customTitle) {
        return true
      }
      return false
    })
  }

  if (tagFilter !== undefined) {
    filtered = filtered.filter(log => log.tag === tagFilter)
  }

  if (branchFilterEnabled && currentBranch) {
    filtered = filtered.filter(log => log.gitBranch === currentBranch)
  }

  if (hasMultipleWorktrees && !showAllWorktrees) {
    filtered = filtered.filter(log => log.projectPath === currentCwd)
  }

  return filtered
}

export function filterLogsByTitle(
  logs: LogOption[],
  searchQuery: string,
): LogOption[] {
  if (!searchQuery) {
    return logs
  }
  const query = searchQuery.toLowerCase()
  return logs.filter(log => {
    const displayedTitle = getLogDisplayTitle(log).toLowerCase()
    const branch = (log.gitBranch || '').toLowerCase()
    const tag = (log.tag || '').toLowerCase()
    const prInfo = log.prNumber
      ? `pr #${log.prNumber} ${log.prRepository || ''}`.toLowerCase()
      : ''
    return (
      displayedTitle.includes(query) ||
      branch.includes(query) ||
      tag.includes(query) ||
      prInfo.includes(query)
    )
  })
}

export function getDisplayedLogs({
  agenticSearchState,
  filteredLogs,
}: {
  agenticSearchState: LogSelectorAgenticSearchState
  filteredLogs: LogOption[]
}): LogOption[] {
  if (
    agenticSearchState.status === 'results' &&
    agenticSearchState.results.length > 0
  ) {
    return agenticSearchState.results
  }
  return filteredLogs
}

export function groupLogsBySessionId(
  filteredLogs: LogOption[],
): Map<string, LogOption[]> {
  const groups = new Map<string, LogOption[]>()

  for (const log of filteredLogs) {
    const sessionId = getSessionIdFromLog(log)
    if (sessionId) {
      const existing = groups.get(sessionId)
      if (existing) {
        existing.push(log)
      } else {
        groups.set(sessionId, [log])
      }
    }
  }

  groups.forEach(logs =>
    logs.sort(
      (a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime(),
    ),
  )

  return groups
}

export function buildLogTreeNodes({
  renameEnabled,
  displayedLogs,
  snippets,
  highlightColor,
  maxLabelWidth,
  showAllProjects,
  showAllWorktrees,
}: {
  renameEnabled: boolean
  displayedLogs: LogOption[]
  snippets: Map<LogOption, Snippet>
  highlightColor: (text: string) => string
  maxLabelWidth: number
  showAllProjects: boolean
  showAllWorktrees: boolean
}): LogTreeNode[] {
  if (!renameEnabled) {
    return []
  }

  const showProjectPath = showAllProjects || showAllWorktrees
  const sessionGroups = groupLogsBySessionId(displayedLogs)

  return Array.from(sessionGroups.entries()).map(
    ([sessionId, groupLogs]): LogTreeNode => {
      const latestLog = groupLogs[0]!
      const indexInFiltered = displayedLogs.indexOf(latestLog)
      const snippet = snippets.get(latestLog)
      const snippetStr = snippet ? formatSnippet(snippet, highlightColor) : null

      if (groupLogs.length === 1) {
        const metadata = buildLogMetadata(latestLog, { showProjectPath })
        return {
          id: `log:${sessionId}:0`,
          value: { log: latestLog, indexInFiltered },
          label: buildLogLabel(latestLog, maxLabelWidth),
          description: snippetStr ? `${metadata}\n  ${snippetStr}` : metadata,
          dimDescription: true,
        }
      }

      const forkCount = groupLogs.length - 1
      const children: LogTreeNode[] = groupLogs.slice(1).map((log, index) => {
        const childIndexInFiltered = displayedLogs.indexOf(log)
        const childSnippet = snippets.get(log)
        const childSnippetStr = childSnippet
          ? formatSnippet(childSnippet, highlightColor)
          : null
        const childMetadata = buildLogMetadata(log, {
          isChild: true,
          showProjectPath,
        })
        return {
          id: `log:${sessionId}:${index + 1}`,
          value: { log, indexInFiltered: childIndexInFiltered },
          label: buildLogLabel(log, maxLabelWidth, { isChild: true }),
          description: childSnippetStr
            ? `${childMetadata}\n      ${childSnippetStr}`
            : childMetadata,
          dimDescription: true,
        }
      })

      const parentMetadata = buildLogMetadata(latestLog, {
        showProjectPath,
      })
      return {
        id: `group:${sessionId}`,
        value: { log: latestLog, indexInFiltered },
        label: buildLogLabel(latestLog, maxLabelWidth, {
          isGroupHeader: true,
          forkCount,
        }),
        description: snippetStr
          ? `${parentMetadata}\n  ${snippetStr}`
          : parentMetadata,
        dimDescription: true,
        children,
      }
    },
  )
}

export function buildLogFlatOptions({
  renameEnabled,
  displayedLogs,
  snippets,
  highlightColor,
  maxLabelWidth,
  showAllProjects,
  showAllWorktrees,
}: {
  renameEnabled: boolean
  displayedLogs: LogOption[]
  snippets: Map<LogOption, Snippet>
  highlightColor: (text: string) => string
  maxLabelWidth: number
  showAllProjects: boolean
  showAllWorktrees: boolean
}): Array<{
  label: string
  description: string
  dimDescription: true
  value: string
}> {
  if (renameEnabled) {
    return []
  }

  return displayedLogs.map((log, index) => {
    const rawSummary = getLogDisplayTitle(log)
    const summaryWithSidechain =
      rawSummary + (log.isSidechain ? ' (sidechain)' : '')
    const summary = normalizeAndTruncateToWidth(
      summaryWithSidechain,
      maxLabelWidth,
    )

    const showProjectPath = showAllProjects || showAllWorktrees
    const metadata = buildLogMetadata(log, { showProjectPath })
    const snippet = snippets.get(log)
    const snippetStr = snippet ? formatSnippet(snippet, highlightColor) : null

    return {
      label: summary,
      description: snippetStr ? `${metadata}\n  ${snippetStr}` : metadata,
      dimDescription: true,
      value: index.toString(),
    }
  })
}

export function getLogExpandCollapseHint({
  renameEnabled,
  focusedLog,
  displayedLogs,
  expandedGroupSessionIds,
}: {
  renameEnabled: boolean
  focusedLog: LogOption | null
  displayedLogs: LogOption[]
  expandedGroupSessionIds: Set<string>
}): string {
  if (!renameEnabled || !focusedLog) return ''
  const sessionId = getSessionIdFromLog(focusedLog)
  if (!sessionId) return ''

  const sessionLogs = displayedLogs.filter(
    log => getSessionIdFromLog(log) === sessionId,
  )
  const hasMultipleLogs = sessionLogs.length > 1

  if (!hasMultipleLogs) return ''

  const isExpanded = expandedGroupSessionIds.has(sessionId)
  const isChildNode = sessionLogs.indexOf(focusedLog) > 0

  if (isChildNode) {
    return '← to collapse'
  }

  return isExpanded ? '← to collapse' : '→ to expand'
}

export function getSessionIdFromGroupNodeId(nodeId: unknown): string | null {
  return typeof nodeId === 'string' && nodeId.startsWith('group:')
    ? nodeId.substring(6)
    : null
}

export function findLogSessionIndex(
  displayedLogs: LogOption[],
  log: LogOption,
): number {
  const targetSessionId = getSessionIdFromLog(log)
  return displayedLogs.findIndex(
    candidate => getSessionIdFromLog(candidate) === targetSessionId,
  )
}

export function getLogSelectorScopeLabel({
  showAllProjects,
  currentCwd,
  branchFilterEnabled,
  currentBranch,
  hasMultipleWorktrees,
  showAllWorktrees,
}: {
  showAllProjects: boolean
  currentCwd: string
  branchFilterEnabled: boolean
  currentBranch: string | null
  hasMultipleWorktrees: boolean
  showAllWorktrees: boolean
}): string {
  const branchScopeSuffix =
    branchFilterEnabled && currentBranch ? ` · branch ${currentBranch}` : ''
  const worktreeScopeSuffix = hasMultipleWorktrees
    ? showAllWorktrees
      ? ' · all worktrees'
      : ' · current worktree'
    : ''
  return showAllProjects
    ? `ALL PROJECTS${branchScopeSuffix}`
    : `${collapseHomePath(currentCwd)}${branchScopeSuffix}${worktreeScopeSuffix}`
}

export function getVisibleLogCount(maxHeight: number): number {
  // Search box takes 3 lines (border top, content, border bottom)
  const searchBoxLines = 3
  // Non-search-box header lines: divider, blank, title/tag tabs, scope, blank
  const headerLines = 5 + searchBoxLines
  // footer divider + hint line
  const footerLines = 2
  return Math.max(1, Math.floor((maxHeight - headerLines - footerLines) / 3))
}

export function getLogSelectorFooterHints({
  exitPending,
  exitKeyName,
  viewMode,
  agenticSearchStatus,
  isAgenticSearchOptionFocused,
  hasToggleAllProjects,
  showAllProjects,
  currentBranch,
  hasMultipleWorktrees,
  showAllWorktrees,
  focusedLog,
  renameEnabled,
  escHint,
  escHintSettings,
  expandCollapseHint,
}: {
  exitPending: boolean
  exitKeyName: string | null
  viewMode: 'list' | 'preview' | 'rename' | 'search'
  agenticSearchStatus: LogSelectorAgenticSearchState['status']
  isAgenticSearchOptionFocused: boolean
  hasToggleAllProjects: boolean
  showAllProjects: boolean
  currentBranch: string | null
  hasMultipleWorktrees: boolean
  showAllWorktrees: boolean
  focusedLog: LogOption | null
  renameEnabled: boolean
  escHint: string
  escHintSettings: string
  expandCollapseHint: string
}): string[] {
  const footerHints: string[] = []
  if (exitPending) {
    footerHints.push(`Press ${exitKeyName} again to exit`)
  } else if (viewMode === 'rename') {
    footerHints.push('Enter to save', `${escHintSettings} to cancel`)
  } else if (agenticSearchStatus === 'searching') {
    footerHints.push('Searching with Claude…', `${escHint} to cancel`)
  } else if (isAgenticSearchOptionFocused) {
    footerHints.push('Enter to search', '↓ to skip', `${escHint} to cancel`)
  } else if (viewMode === 'search') {
    footerHints.push('Type to Search', 'Enter to select', `${escHint} to clear`)
  } else {
    if (hasToggleAllProjects) {
      footerHints.push(
        `Ctrl+A to show ${showAllProjects ? 'current dir' : 'all projects'}`,
      )
    }
    if (currentBranch) {
      footerHints.push('Ctrl+B to toggle branch')
    }
    if (hasMultipleWorktrees) {
      footerHints.push(
        `Ctrl+W to show ${showAllWorktrees ? 'current worktree' : 'all worktrees'}`,
      )
    }
    // Preview only renders with the rename/custom-title feature; advertising
    // it in flat view would trap the user in a phantom mode.
    if (focusedLog && renameEnabled) {
      footerHints.push('Ctrl+V to preview')
    }
    if (focusedLog) {
      footerHints.push('Ctrl+R to rename')
    }
    footerHints.push('Type to search', `${escHint} to cancel`)
    if (expandCollapseHint) {
      footerHints.push(expandCollapseHint)
    }
  }
  return footerHints
}
