import figures from 'figures'
import React from 'react'
import { useExitOnCtrlCDWithKeybindings } from '../hooks/useExitOnCtrlCDWithKeybindings.js'
import { useSearchInput } from '../hooks/useSearchInput.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { applyColor } from '../ink/colorize.js'
import type { Color } from '../ink/styles.js'
import { Box, Text, useInput, useTerminalFocus, useTheme } from '../ink.js'
import { useKeybinding } from '../keybindings/useKeybinding.js'
import { useShortcutDisplay } from '../keybindings/useShortcutDisplay.js'

import { getOriginalCwd } from '../bootstrap/state.js'
import type { LogOption } from '../types/logs.js'
import { useIsInsideModal } from '../context/modalContext.js'
import type { SessionSearchScope } from '../utils/agenticSessionSearch.js'
import { truncateToWidth } from '../utils/format.js'
import { getBranch } from '../utils/git.js'
import { getLogDisplayTitle } from '../utils/log.js'
import {
  isCustomTitleEnabled,
  getSessionIdFromLog,
  saveCustomTitle,
} from '../utils/sessionStorage.js'
import { getTheme } from '../utils/theme.js'
import { Select } from './CustomSelect/select.js'
import { Divider } from './design-system/Divider.js'
import { SearchBox } from './SearchBox.js'
import { SessionPreview } from './SessionPreview.js'
import { Spinner } from './Spinner.js'
import { TagTabs } from './TagTabs.js'
import TextInput from './TextInput.js'
import { TreeSelect } from './ui/TreeSelect.js'
import {
  buildLogFlatOptions,
  buildLogTreeNodes,
  filterLogsByTitle,
  filterLogsForDisplay,
  findLogSessionIndex,
  getDisplayedLogs,
  getLogExpandCollapseHint,
  getLogSelectorFooterHints,
  getLogSelectorScopeLabel,
  getSessionIdFromGroupNodeId,
  getTagTabs,
  getUniqueTags,
  getVisibleLogCount,
  loadHasMultipleWorktrees,
  type LogSelectorAgenticSearchState as AgenticSearchState,
  type LogTreeNode,
  type Snippet,
} from './LogSelectorModel.js'

export type LogSelectorProps = {
  logs: LogOption[]
  maxHeight?: number
  forceWidth?: number
  onCancel?: () => void
  onSelect: (log: LogOption) => void
  onLogsChanged?: () => void
  onLoadMore?: (count: number) => void
  initialSearchQuery?: string
  showAllProjects?: boolean
  onToggleAllProjects?: () => void
  onAgenticSearch?: (
    query: string,
    logs: LogOption[],
    signal: AbortSignal | undefined,
    scope: SessionSearchScope,
  ) => Promise<LogOption[]>
}

export function LogSelector({
  logs,
  maxHeight = Infinity,
  forceWidth,
  onCancel,
  onSelect,
  onLogsChanged,
  onLoadMore,
  initialSearchQuery,
  showAllProjects = false,
  onToggleAllProjects,
  onAgenticSearch,
}: LogSelectorProps): React.ReactNode {
  const terminalSize = useTerminalSize()
  const columns = forceWidth === undefined ? terminalSize.columns : forceWidth
  const exitState = useExitOnCtrlCDWithKeybindings(onCancel)
  const isTerminalFocused = useTerminalFocus()
  const isResumeWithRenameEnabled = isCustomTitleEnabled()
  const [themeName] = useTheme()
  const theme = getTheme(themeName)
  const highlightColor = React.useMemo(
    () => (text: string) => applyColor(text, theme.warning as Color),
    [theme.warning],
  )
  const [currentBranch, setCurrentBranch] = React.useState<string | null>(null)
  const [branchFilterEnabled, setBranchFilterEnabled] = React.useState(false)
  const [showAllWorktrees, setShowAllWorktrees] = React.useState(false)
  const [hasMultipleWorktrees, setHasMultipleWorktrees] = React.useState(false)
  const currentCwd = React.useMemo(() => getOriginalCwd(), [])
  const insideModal = useIsInsideModal()
  const [renameValue, setRenameValue] = React.useState('')
  const [renameCursorOffset, setRenameCursorOffset] = React.useState(0)
  const [expandedGroupSessionIds, setExpandedGroupSessionIds] = React.useState<
    Set<string>
  >(new Set())
  const [focusedNode, setFocusedNode] = React.useState<LogTreeNode | null>(null)
  const [focusedIndex, setFocusedIndex] = React.useState(1)
  const [viewMode, setViewMode] = React.useState<
    'list' | 'preview' | 'rename' | 'search'
  >('list')
  const [previewLog, setPreviewLog] = React.useState<LogOption | null>(null)
  const prevFocusedIdRef = React.useRef<string | null>(null)
  const [selectedTagIndex, setSelectedTagIndex] = React.useState(0)
  // Display text for the (possibly user-rebound) cancel shortcut, used in the
  // footer hint strings. Rename mode binds confirm:no under the Settings
  // context; everything else uses Confirmation.
  const escHint = useShortcutDisplay('confirm:no', 'Confirmation')
  const escHintSettings = useShortcutDisplay('confirm:no', 'Settings')

  const [agenticSearchState, setAgenticSearchState] =
    React.useState<AgenticSearchState>({ status: 'idle' })
  const [isAgenticSearchOptionFocused, setIsAgenticSearchOptionFocused] =
    React.useState(false)
  const agenticSearchAbortRef = React.useRef<AbortController | null>(null)

  const {
    query: searchQuery,
    setQuery: setSearchQuery,
    cursorOffset: searchCursorOffset,
    handleKeyDown: searchInputKeyDown,
  } = useSearchInput({
    isActive:
      viewMode === 'search' && agenticSearchState.status !== 'searching',
    onExit: () => {
      setViewMode('list')
    },
    onExitUp: () => {
      setViewMode('list')
    },
    passthroughCtrlKeys: ['n', 'a', 'b', 'w'],
    initialQuery: initialSearchQuery || '',
  })

  // Debounce transcript search for performance (title search is instant)
  const deferredSearchQuery = React.useDeferredValue(searchQuery)

  React.useEffect(() => {
    void getBranch().then(setCurrentBranch)
    void loadHasMultipleWorktrees(currentCwd).then(setHasMultipleWorktrees)
  }, [currentCwd])

  // Compute unique tags from logs (before any filtering)
  const uniqueTags = React.useMemo(() => getUniqueTags(logs), [logs])
  const hasTags = uniqueTags.length > 0
  const tagTabs = React.useMemo(() => getTagTabs(uniqueTags), [uniqueTags])

  // Clamp out-of-bounds index (e.g., after logs change) without an extra render
  const effectiveTagIndex =
    tagTabs.length > 0 && selectedTagIndex < tagTabs.length
      ? selectedTagIndex
      : 0
  const selectedTab = tagTabs[effectiveTagIndex]
  const tagFilter = selectedTab === 'All' ? undefined : selectedTab

  const baseFilteredLogs = React.useMemo(
    () =>
      filterLogsForDisplay({
        logs,
        renameEnabled: isResumeWithRenameEnabled,
        tagFilter,
        branchFilterEnabled,
        currentBranch,
        hasMultipleWorktrees,
        showAllWorktrees,
        currentCwd,
      }),
    [
      logs,
      isResumeWithRenameEnabled,
      tagFilter,
      branchFilterEnabled,
      currentBranch,
      hasMultipleWorktrees,
      showAllWorktrees,
      currentCwd,
    ],
  )

  const titleFilteredLogs = React.useMemo(
    () => filterLogsByTitle(baseFilteredLogs, searchQuery),
    [baseFilteredLogs, searchQuery],
  )

  const { filteredLogs, snippets } = React.useMemo(() => {
    const snippetMap = new Map<LogOption, Snippet>()
    return { filteredLogs: titleFilteredLogs, snippets: snippetMap }
  }, [titleFilteredLogs])

  const displayedLogs = React.useMemo(
    () => getDisplayedLogs({ agenticSearchState, filteredLogs }),
    [agenticSearchState, filteredLogs],
  )

  const maxLabelWidth = Math.max(30, columns - 4)

  const treeNodes = React.useMemo<LogTreeNode[]>(
    () =>
      buildLogTreeNodes({
        renameEnabled: isResumeWithRenameEnabled,
        displayedLogs,
        snippets,
        highlightColor,
        maxLabelWidth,
        showAllProjects,
        showAllWorktrees,
      }),
    [
      isResumeWithRenameEnabled,
      displayedLogs,
      maxLabelWidth,
      showAllProjects,
      showAllWorktrees,
      snippets,
      highlightColor,
    ],
  )

  const flatOptions = React.useMemo(
    () =>
      buildLogFlatOptions({
        renameEnabled: isResumeWithRenameEnabled,
        displayedLogs,
        snippets,
        highlightColor,
        maxLabelWidth,
        showAllProjects,
        showAllWorktrees,
      }),
    [
      isResumeWithRenameEnabled,
      displayedLogs,
      highlightColor,
      maxLabelWidth,
      showAllProjects,
      showAllWorktrees,
      snippets,
    ],
  )

  const isEmpty = logs.length === 0

  // Derive the focused log from focusedNode. focusedNode survives a filter
  // toggle that empties the list, and a log that is no longer displayed must not
  // keep driving preview/rename or their footer hints.
  const focusedLog = isEmpty ? null : (focusedNode?.value.log ?? null)

  const expandCollapseHint = getLogExpandCollapseHint({
    renameEnabled: isResumeWithRenameEnabled,
    focusedLog,
    displayedLogs,
    expandedGroupSessionIds,
  })

  const handleRenameSubmit = React.useCallback(async () => {
    const sessionId = focusedLog ? getSessionIdFromLog(focusedLog) : undefined
    if (!focusedLog || !sessionId) {
      setViewMode('list')
      setRenameValue('')
      return
    }

    if (renameValue.trim()) {
      // Pass fullPath for cross-project sessions (different worktrees)
      await saveCustomTitle(sessionId, renameValue.trim(), focusedLog.fullPath)
      if (isResumeWithRenameEnabled && onLogsChanged) {
        onLogsChanged()
      }
    }
    setViewMode('list')
    setRenameValue('')
  }, [focusedLog, renameValue, onLogsChanged, isResumeWithRenameEnabled])

  const exitSearchMode = React.useCallback(() => {
    setViewMode('list')
  }, [])

  const enterSearchMode = React.useCallback(() => {
    setViewMode('search')
  }, [])

  const resetAgenticSearchState = React.useCallback(() => {
    agenticSearchAbortRef.current?.abort()
    setAgenticSearchState({ status: 'idle' })
    setIsAgenticSearchOptionFocused(false)
    setFocusedNode(null)
    setFocusedIndex(1)
  }, [])

  const handleAgenticSearch = React.useCallback(async () => {
    if (!searchQuery.trim() || !onAgenticSearch) {
      return
    }

    agenticSearchAbortRef.current?.abort()
    const abortController = new AbortController()
    agenticSearchAbortRef.current = abortController

    setAgenticSearchState({ status: 'searching' })

    try {
      const results = await onAgenticSearch(
        searchQuery,
        logs,
        abortController.signal,
        {
          allProjects: showAllProjects,
          allWorktrees: showAllWorktrees,
          branch: branchFilterEnabled ? currentBranch : null,
          currentCwd,
        },
      )
      if (abortController.signal.aborted) {
        return
      }
      setAgenticSearchState({ status: 'results', results, query: searchQuery })
    } catch (error) {
      if (abortController.signal.aborted) {
        return
      }
      setAgenticSearchState({
        status: 'error',
        message: error instanceof Error ? error.message : 'Search failed',
      })
    }
  }, [
    searchQuery,
    onAgenticSearch,
    logs,
    showAllProjects,
    showAllWorktrees,
    branchFilterEnabled,
    currentBranch,
    currentCwd,
  ])

  React.useEffect(() => {
    if (
      agenticSearchState.status !== 'idle' &&
      agenticSearchState.status !== 'searching'
    ) {
      if (
        (agenticSearchState.status === 'results' &&
          agenticSearchState.query !== searchQuery) ||
        agenticSearchState.status === 'error'
      ) {
        setAgenticSearchState({ status: 'idle' })
      }
    }
  }, [searchQuery, agenticSearchState])

  React.useEffect(() => {
    return () => {
      agenticSearchAbortRef.current?.abort()
    }
  }, [])

  const prevAgenticStatusRef = React.useRef(agenticSearchState.status)
  React.useEffect(() => {
    const prevStatus = prevAgenticStatusRef.current
    prevAgenticStatusRef.current = agenticSearchState.status

    if (prevStatus === 'searching' && agenticSearchState.status === 'results') {
      if (isResumeWithRenameEnabled && treeNodes.length > 0) {
        setFocusedNode(treeNodes[0]!)
      } else if (!isResumeWithRenameEnabled && displayedLogs.length > 0) {
        const firstLog = displayedLogs[0]!
        setFocusedNode({
          id: '0',
          value: { log: firstLog, indexInFiltered: 0 },
          label: '',
        })
      }
    }
  }, [
    agenticSearchState.status,
    isResumeWithRenameEnabled,
    treeNodes,
    displayedLogs,
  ])

  const handleFlatOptionsSelectFocus = React.useCallback(
    (value: string) => {
      const index = parseInt(value, 10)
      const log = displayedLogs[index]
      if (!log || prevFocusedIdRef.current === index.toString()) {
        return
      }
      prevFocusedIdRef.current = index.toString()
      setFocusedNode({
        id: index.toString(),
        value: { log, indexInFiltered: index },
        label: '',
      })
      setFocusedIndex(index + 1)
    },
    [displayedLogs],
  )

  const handleTreeSelectFocus = React.useCallback(
    (node: LogTreeNode) => {
      setFocusedNode(node)
      const index = findLogSessionIndex(displayedLogs, node.value.log)
      if (index >= 0) {
        setFocusedIndex(index + 1)
      }
    },
    [displayedLogs],
  )

  // Escape to abort agentic search in progress
  useKeybinding(
    'confirm:no',
    () => {
      agenticSearchAbortRef.current?.abort()
      setAgenticSearchState({ status: 'idle' })
    },
    {
      context: 'Confirmation',
      isActive:
        viewMode !== 'preview' && agenticSearchState.status === 'searching',
    },
  )

  // Escape in rename mode - exit rename mode
  // Use Settings context so 'n' key doesn't exit (allows typing 'n' in rename input)
  useKeybinding(
    'confirm:no',
    () => {
      setViewMode('list')
      setRenameValue('')
    },
    {
      context: 'Settings',
      isActive:
        viewMode === 'rename' && agenticSearchState.status !== 'searching',
    },
  )

  useKeybinding(
    'confirm:no',
    () => {
      setSearchQuery('')
      setIsAgenticSearchOptionFocused(false)
      onCancel?.()
    },
    {
      context: 'Confirmation',
      isActive:
        viewMode !== 'preview' &&
        viewMode !== 'rename' &&
        viewMode !== 'search' &&
        isAgenticSearchOptionFocused &&
        agenticSearchState.status !== 'searching',
    },
  )

  // Escape with an empty list — neither Select nor TreeSelect is mounted, so
  // nothing else owns escape and the picker would be unexitable.
  useKeybinding(
    'confirm:no',
    () => {
      onCancel?.()
    },
    {
      context: 'Confirmation',
      isActive:
        isEmpty &&
        viewMode !== 'preview' &&
        viewMode !== 'rename' &&
        viewMode !== 'search' &&
        !isAgenticSearchOptionFocused &&
        agenticSearchState.status !== 'searching',
    },
  )

  useInput(
    (input, key) => {
      if (viewMode === 'preview') {
        // Preview mode handles its own input
        return
      }

      if (agenticSearchState.status === 'searching') {
        return
      }

      if (viewMode === 'rename') {
        // Rename escape goes through the keybinding above; TextInput owns other input
      } else if (viewMode === 'search') {
        const lowerInput = input.toLowerCase()
        if (lowerInput === 'n' && key.ctrl) {
          exitSearchMode()
        } else if (lowerInput === 'a' && key.ctrl && onToggleAllProjects) {
          resetAgenticSearchState()
          onToggleAllProjects()
        } else if (lowerInput === 'b' && key.ctrl) {
          resetAgenticSearchState()
          setBranchFilterEnabled(prev => !prev)
        } else if (lowerInput === 'w' && key.ctrl && hasMultipleWorktrees) {
          resetAgenticSearchState()
          setShowAllWorktrees(prev => !prev)
        } else if (key.return || key.downArrow) {
          if (
            searchQuery.trim() &&
            onAgenticSearch &&
            agenticSearchState.status !== 'results'
          ) {
            setIsAgenticSearchOptionFocused(true)
          }
        }
      } else {
        if (isAgenticSearchOptionFocused) {
          if (key.return) {
            void handleAgenticSearch()
            setIsAgenticSearchOptionFocused(false)
            return
          } else if (key.downArrow) {
            setIsAgenticSearchOptionFocused(false)
            return
          } else if (key.upArrow) {
            setViewMode('search')
            setIsAgenticSearchOptionFocused(false)
            return
          }
        }

        if (hasTags && key.tab) {
          const offset = key.shift ? -1 : 1
          setSelectedTagIndex(prev => {
            const current = prev < tagTabs.length ? prev : 0
            const newIndex =
              (current + tagTabs.length + offset) % tagTabs.length
            const newTab = tagTabs[newIndex]
            return newIndex
          })
          return
        }

        const keyIsNotCtrlOrMeta = !key.ctrl && !key.meta
        const lowerInput = input.toLowerCase()
        // Ctrl+letter shortcuts for actions (freeing up plain letters for type-to-search)
        if (lowerInput === 'a' && key.ctrl && onToggleAllProjects) {
          resetAgenticSearchState()
          onToggleAllProjects()
        } else if (lowerInput === 'b' && key.ctrl) {
          resetAgenticSearchState()
          const newEnabled = !branchFilterEnabled
          setBranchFilterEnabled(newEnabled)
        } else if (lowerInput === 'w' && key.ctrl && hasMultipleWorktrees) {
          resetAgenticSearchState()
          const newValue = !showAllWorktrees
          setShowAllWorktrees(newValue)
        } else if (lowerInput === '/' && keyIsNotCtrlOrMeta) {
          setViewMode('search')
        } else if (lowerInput === 'r' && key.ctrl && focusedLog) {
          setViewMode('rename')
          setRenameValue('')
        } else if (
          lowerInput === 'v' &&
          key.ctrl &&
          focusedLog &&
          isResumeWithRenameEnabled
        ) {
          setPreviewLog(focusedLog)
          setViewMode('preview')
        } else if (
          // When empty there is no focusedLog to gate on, but the empty state
          // still advertises "Type to search" (useful after Ctrl+A).
          (focusedLog || isEmpty) &&
          keyIsNotCtrlOrMeta &&
          input.length > 0 &&
          !/^\s+$/.test(input)
        ) {
          setViewMode('search')
          setSearchQuery(input)
        }
      }
    },
    { isActive: true },
  )

  // Persistent scope line: what set of transcripts the list (and search)
  // covers. Always rendered — including while searching — so the scope is
  // never ambiguous.
  const scopeLabel = getLogSelectorScopeLabel({
    showAllProjects,
    currentCwd,
    branchFilterEnabled,
    currentBranch,
    hasMultipleWorktrees,
    showAllWorktrees,
  })

  const visibleCount = getVisibleLogCount(maxHeight)

  // Progressive loading: request more logs when user scrolls near the end
  React.useEffect(() => {
    if (!onLoadMore) return
    const buffer = visibleCount * 2
    if (focusedIndex + buffer >= displayedLogs.length) {
      onLoadMore(visibleCount * 3)
    }
  }, [focusedIndex, visibleCount, displayedLogs.length, onLoadMore])

  if (viewMode === 'preview' && previewLog && isResumeWithRenameEnabled) {
    return (
      <SessionPreview
        log={previewLog}
        onExit={() => {
          setViewMode('list')
          setPreviewLog(null)
        }}
        onSelect={onSelect}
      />
    )
  }

  // Pinned footer: a dim divider plus a single hint line, truncated to the
  // panel width so it can never wrap into the list.
  const footerHints = getLogSelectorFooterHints({
    exitPending: exitState.pending,
    exitKeyName: exitState.keyName,
    viewMode,
    agenticSearchStatus: agenticSearchState.status,
    isAgenticSearchOptionFocused,
    hasToggleAllProjects: !!onToggleAllProjects,
    showAllProjects,
    currentBranch,
    hasMultipleWorktrees,
    showAllWorktrees,
    focusedLog,
    renameEnabled: isResumeWithRenameEnabled,
    escHint,
    escHintSettings,
    expandCollapseHint,
  })
  const footerText = truncateToWidth(
    footerHints.join(' · '),
    Math.max(20, columns - 2),
  )

  return (
    <Box
      flexDirection="column"
      height={maxHeight - 1}
      // Dispatch target for search editing: useSearchInput's handleKeyDown
      // runs here (before useInput listeners) and self-gates on isActive,
      // so list/rename/agent-focus modes fall through to the emitter.
      tabIndex={0}
      autoFocus
      onKeyDown={searchInputKeyDown}
    >
      {!insideModal && (
        <>
          <Box flexShrink={0}>
            <Divider color="suggestion" />
          </Box>
          <Box flexShrink={0}>
            <Text> </Text>
          </Box>
        </>
      )}

      {hasTags ? (
        <TagTabs
          tabs={tagTabs}
          selectedIndex={effectiveTagIndex}
          availableWidth={columns}
          showAllProjects={showAllProjects}
        />
      ) : (
        <Box flexShrink={0}>
          <Text bold color="suggestion">
            Resume Session
            {viewMode === 'list' && displayedLogs.length > visibleCount && (
              <Text dimColor>
                {' '}
                ({focusedIndex} of {displayedLogs.length})
              </Text>
            )}
          </Text>
        </Box>
      )}
      <SearchBox
        query={searchQuery}
        isFocused={viewMode === 'search'}
        isTerminalFocused={isTerminalFocused}
        cursorOffset={searchCursorOffset}
      />
      <Box flexShrink={0} paddingLeft={2}>
        <Text dimColor>
          Scope:{' '}
          {showAllProjects ? (
            <Text bold color="suggestion">
              {scopeLabel}
            </Text>
          ) : (
            <Text>{scopeLabel}</Text>
          )}
        </Text>
      </Box>
      <Box flexShrink={0}>
        <Text> </Text>
      </Box>

      {agenticSearchState.status === 'searching' && (
        <Box paddingLeft={1} flexShrink={0}>
          <Spinner />
          <Text> Searching…</Text>
        </Box>
      )}

      {agenticSearchState.status === 'results' &&
        agenticSearchState.results.length > 0 && (
          <Box paddingLeft={1} marginBottom={1} flexShrink={0}>
            <Text dimColor italic>
              Free Code found these results:
            </Text>
          </Box>
        )}

      {agenticSearchState.status === 'results' &&
        agenticSearchState.results.length === 0 && (
          <Box paddingLeft={1} marginBottom={1} flexShrink={0}>
            <Text dimColor italic>
              No matching sessions found.
            </Text>
          </Box>
        )}

      {agenticSearchState.status === 'error' && (
        <Box paddingLeft={1} marginBottom={1} flexShrink={0}>
          <Text color="error">Search failed: {agenticSearchState.message}</Text>
        </Box>
      )}

      {Boolean(searchQuery.trim()) &&
        onAgenticSearch &&
        agenticSearchState.status !== 'searching' &&
        agenticSearchState.status !== 'results' &&
        agenticSearchState.status !== 'error' && (
          <Box flexShrink={0} flexDirection="column">
            <Box flexDirection="row" gap={1}>
              <Text
                color={isAgenticSearchOptionFocused ? 'suggestion' : undefined}
              >
                {isAgenticSearchOptionFocused ? figures.pointer : ' '}
              </Text>
              <Text
                color={isAgenticSearchOptionFocused ? 'suggestion' : undefined}
                bold={isAgenticSearchOptionFocused}
              >
                Search deeply using Free Code →
              </Text>
            </Box>
            <Box height={1} />
          </Box>
        )}

      {agenticSearchState.status === 'searching' ? null : isEmpty ? (
        <Box paddingLeft={2} flexDirection="column" flexShrink={0}>
          <Text>
            No conversations found in{' '}
            {showAllProjects ? 'any project' : 'this project'}.
          </Text>
          {onToggleAllProjects && (
            <Text dimColor>
              Ctrl+A to show {showAllProjects ? 'current dir' : 'all projects'}
            </Text>
          )}
        </Box>
      ) : viewMode === 'rename' && focusedLog ? (
        <Box paddingLeft={2} flexDirection="column">
          <Text bold>Rename session:</Text>
          <Box paddingTop={1}>
            <TextInput
              value={renameValue}
              onChange={setRenameValue}
              onSubmit={handleRenameSubmit}
              placeholder={getLogDisplayTitle(
                focusedLog!,
                'Enter new session name',
              )}
              columns={columns}
              cursorOffset={renameCursorOffset}
              onChangeCursorOffset={setRenameCursorOffset}
              showCursor={true}
            />
          </Box>
        </Box>
      ) : isResumeWithRenameEnabled ? (
        <TreeSelect
          nodes={treeNodes}
          onSelect={node => {
            onSelect(node.value.log)
          }}
          onFocus={handleTreeSelectFocus}
          onCancel={onCancel}
          focusNodeId={focusedNode?.id}
          visibleOptionCount={visibleCount}
          layout="expanded"
          isDisabled={viewMode === 'search' || isAgenticSearchOptionFocused}
          hideIndexes={false}
          isNodeExpanded={nodeId => {
            if (viewMode === 'search' || branchFilterEnabled) {
              return true
            }
            // Extract sessionId from node ID (format: "group:sessionId")
            const sessionId = getSessionIdFromGroupNodeId(nodeId)
            return sessionId ? expandedGroupSessionIds.has(sessionId) : false
          }}
          onExpand={nodeId => {
            const sessionId = getSessionIdFromGroupNodeId(nodeId)
            if (sessionId) {
              setExpandedGroupSessionIds(prev => new Set(prev).add(sessionId))
            }
          }}
          onCollapse={nodeId => {
            const sessionId = getSessionIdFromGroupNodeId(nodeId)
            if (sessionId) {
              setExpandedGroupSessionIds(prev => {
                const newSet = new Set(prev)
                newSet.delete(sessionId)
                return newSet
              })
            }
          }}
          onUpFromFirstItem={enterSearchMode}
        />
      ) : (
        <Select
          options={flatOptions}
          onChange={value => {
            // Old flat list mode - index directly maps to displayedLogs
            const itemIndex = parseInt(value, 10)
            const log = displayedLogs[itemIndex]
            if (log) {
              onSelect(log)
            }
          }}
          visibleOptionCount={visibleCount}
          onCancel={onCancel}
          onFocus={handleFlatOptionsSelectFocus}
          defaultFocusValue={focusedNode?.id.toString()}
          layout="expanded"
          isDisabled={viewMode === 'search' || isAgenticSearchOptionFocused}
          onUpFromFirstItem={enterSearchMode}
        />
      )}
      <Box flexShrink={0} flexDirection="column">
        <Divider />
        <Box paddingLeft={2}>
          <Text dimColor>{footerText}</Text>
        </Box>
      </Box>
    </Box>
  )
}
