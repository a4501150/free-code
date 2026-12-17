import figures from 'figures'
import React, { Suspense, use, useEffect, useMemo, useState } from 'react'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- raw j/k/arrow stats navigation
import { Ansi, Box, Text, useInput } from '../ink.js'
import { formatDuration, formatNumber } from '../utils/format.js'
import { renderModelName } from '../utils/model/model.js'
import {
  aggregateClaudeCodeStatsForRange,
  type ClaudeCodeStats,
  type StatsDateRange,
} from '../utils/stats.js'
import {
  copyStatsScreenshot,
  DATE_RANGE_LABELS,
  DATE_RANGE_ORDER,
  formatPeakDay,
  generateFunFactoid,
  getModelEntries,
  getModelsTabModel,
  getModelTokenPercentage,
  getNextDateRange,
  getRangeDays,
  getTotalTokens,
  getUsageTotals,
  loadAllTimeStats,
  renderActivityHeatmap,
  SUB_TABS,
  type StatsResult,
  type StatsSubTab as SubTab,
} from './statsModel.js'
import { Byline } from './design-system/Byline.js'
import { ConfigurableShortcutHint } from './ConfigurableShortcutHint.js'
import { KeyboardShortcutHint } from './design-system/KeyboardShortcutHint.js'
import { useTabHeaderFocus } from './design-system/Tabs.js'
import { Spinner } from './Spinner.js'

export function Stats(): React.ReactNode {
  const allTimePromise = useMemo(() => loadAllTimeStats(), [])

  return (
    <Suspense
      fallback={
        <Box marginTop={1}>
          <Spinner />
          <Text> Loading your Claude Code stats…</Text>
        </Box>
      }
    >
      <StatsContent allTimePromise={allTimePromise} />
    </Suspense>
  )
}

type StatsContentProps = {
  allTimePromise: Promise<StatsResult>
}

/**
 * Inner component that uses React 19's use() to read the stats promise.
 * Suspends while loading all-time stats, then handles date range changes without suspending.
 */
function StatsContent({ allTimePromise }: StatsContentProps): React.ReactNode {
  const allTimeResult = use(allTimePromise)
  const [dateRange, setDateRange] = useState<StatsDateRange>('all')
  const [statsCache, setStatsCache] = useState<
    Partial<Record<StatsDateRange, ClaudeCodeStats>>
  >({})
  const [isLoadingFiltered, setIsLoadingFiltered] = useState(false)
  const [activeTab, setActiveTab] = useState<SubTab>('Overview')
  const [copyStatus, setCopyStatus] = useState<string | null>(null)

  useEffect(() => {
    if (dateRange === 'all') {
      return
    }

    if (statsCache[dateRange]) {
      return
    }

    let cancelled = false
    setIsLoadingFiltered(true)

    aggregateClaudeCodeStatsForRange(dateRange)
      .then(data => {
        if (!cancelled) {
          setStatsCache(prev => ({ ...prev, [dateRange]: data }))
          setIsLoadingFiltered(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoadingFiltered(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [dateRange, statsCache])

  const displayStats =
    dateRange === 'all'
      ? allTimeResult.type === 'success'
        ? allTimeResult.data
        : null
      : (statsCache[dateRange] ??
        (allTimeResult.type === 'success' ? allTimeResult.data : null))

  const allTimeStats =
    allTimeResult.type === 'success' ? allTimeResult.data : null

  const { headerFocused, focusHeader } = useTabHeaderFocus()

  useInput((input, key) => {
    if (!headerFocused) {
      if (key.tab || key.rightArrow) {
        setActiveTab('Models')
      } else if (key.leftArrow) {
        setActiveTab('Overview')
      } else if (key.upArrow && activeTab === 'Overview') {
        focusHeader()
      }
    }
    if (input === 'r' && !key.ctrl && !key.meta) {
      setDateRange(getNextDateRange(dateRange))
    }
    if (key.ctrl && input === 's' && displayStats) {
      void handleScreenshot(displayStats, activeTab, setCopyStatus)
    }
  })

  if (allTimeResult.type === 'error') {
    return (
      <Box marginTop={1}>
        <Text color="error">Failed to load stats: {allTimeResult.message}</Text>
      </Box>
    )
  }

  if (allTimeResult.type === 'empty') {
    return (
      <Box marginTop={1}>
        <Text color="warning">
          No stats available yet. Start using Claude Code!
        </Text>
      </Box>
    )
  }

  if (!displayStats || !allTimeStats) {
    return (
      <Box marginTop={1}>
        <Spinner />
        <Text> Loading stats…</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingLeft={1}>
      <Box gap={1}>
        {SUB_TABS.map(tab => (
          <Text key={tab}>
            {' '}
            {tab === activeTab ? (
              <Text bold color="claude">
                {tab}
              </Text>
            ) : (
              <Text dimColor>{tab}</Text>
            )}{' '}
          </Text>
        ))}
      </Box>
      {activeTab === 'Overview' ? (
        <OverviewTab
          stats={displayStats}
          allTimeStats={allTimeStats}
          dateRange={dateRange}
          isLoading={isLoadingFiltered}
        />
      ) : (
        <ModelsTab
          stats={displayStats}
          dateRange={dateRange}
          isLoading={isLoadingFiltered}
        />
      )}
      <Box marginTop={1}>
        <Text dimColor>
          <Byline>
            {headerFocused ? (
              <KeyboardShortcutHint shortcut="←/→ tab" action="switch tabs" />
            ) : (
              <KeyboardShortcutHint shortcut="←/→ tab" action="switch views" />
            )}
            {headerFocused ? (
              <KeyboardShortcutHint shortcut="↓" action="enter" />
            ) : (
              <KeyboardShortcutHint shortcut="↑" action="tabs" />
            )}
            <KeyboardShortcutHint shortcut="r" action="cycle dates" />
            <KeyboardShortcutHint shortcut="ctrl+s" action="copy" />
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Settings"
              description="close"
            />
            {copyStatus ? <Text>{copyStatus}</Text> : null}
          </Byline>
        </Text>
      </Box>
    </Box>
  )
}

function DateRangeSelector({
  dateRange,
  isLoading,
}: {
  dateRange: StatsDateRange
  isLoading: boolean
}): React.ReactNode {
  return (
    <Box marginBottom={1} gap={1}>
      <Box>
        {DATE_RANGE_ORDER.map((range, i) => (
          <Text key={range}>
            {i > 0 && <Text dimColor> · </Text>}
            {range === dateRange ? (
              <Text bold color="claude">
                {DATE_RANGE_LABELS[range]}
              </Text>
            ) : (
              <Text dimColor>{DATE_RANGE_LABELS[range]}</Text>
            )}
          </Text>
        ))}
      </Box>
      {isLoading && <Spinner />}
    </Box>
  )
}

function OverviewTab({
  stats,
  allTimeStats,
  dateRange,
  isLoading,
}: {
  stats: ClaudeCodeStats
  allTimeStats: ClaudeCodeStats
  dateRange: StatsDateRange
  isLoading: boolean
}): React.ReactNode {
  const { columns: terminalWidth } = useTerminalSize()

  const modelEntries = getModelEntries(stats)
  const favoriteModel = modelEntries[0]
  const totalTokens = getTotalTokens(modelEntries)
  const totals = getUsageTotals(modelEntries)

  // Memoize the factoid so it doesn't change when switching tabs
  const factoid = useMemo(
    () => generateFunFactoid(stats, totalTokens),
    [stats, totalTokens],
  )

  const rangeDays = getRangeDays(dateRange, stats.totalDays)

  return (
    <Box flexDirection="column" marginTop={1}>
      {/* Activity Heatmap - always shows all-time data */}
      {allTimeStats.dailyActivity.length > 0 && (
        <Box flexDirection="column" marginBottom={1}>
          <Ansi>
            {renderActivityHeatmap(allTimeStats.dailyActivity, terminalWidth)}
          </Ansi>
        </Box>
      )}

      <DateRangeSelector dateRange={dateRange} isLoading={isLoading} />

      <Box flexDirection="row" gap={4} marginBottom={1}>
        <Box flexDirection="column" width={28}>
          {favoriteModel && (
            <Text wrap="truncate">
              Favorite model:{' '}
              <Text color="claude" bold>
                {renderModelName(favoriteModel[0])}
              </Text>
            </Text>
          )}
        </Box>
        <Box flexDirection="column" width={28}>
          <Text wrap="truncate">
            Total tokens:{' '}
            <Text color="claude">{formatNumber(totalTokens)}</Text>
          </Text>
        </Box>
      </Box>

      <Box flexDirection="row" gap={4}>
        <Box flexDirection="column" width={28}>
          <Text wrap="truncate">
            Sessions:{' '}
            <Text color="claude">{formatNumber(stats.totalSessions)}</Text>
          </Text>
        </Box>
        <Box flexDirection="column" width={28}>
          {stats.longestSession && (
            <Text wrap="truncate">
              Longest session:{' '}
              <Text color="claude">
                {formatDuration(stats.longestSession.duration)}
              </Text>
            </Text>
          )}
        </Box>
      </Box>

      <Box flexDirection="row" gap={4}>
        <Box flexDirection="column" width={28}>
          <Text wrap="truncate">
            Active days: <Text color="claude">{stats.activeDays}</Text>
            <Text color="subtle">/{rangeDays}</Text>
          </Text>
        </Box>
        <Box flexDirection="column" width={28}>
          <Text wrap="truncate">
            Longest streak:{' '}
            <Text color="claude" bold>
              {stats.streaks.longestStreak}
            </Text>{' '}
            {stats.streaks.longestStreak === 1 ? 'day' : 'days'}
          </Text>
        </Box>
      </Box>

      <Box flexDirection="row" gap={4}>
        <Box flexDirection="column" width={28}>
          {stats.peakActivityDay && (
            <Text wrap="truncate">
              Most active day:{' '}
              <Text color="claude">{formatPeakDay(stats.peakActivityDay)}</Text>
            </Text>
          )}
        </Box>
        <Box flexDirection="column" width={28}>
          <Text wrap="truncate">
            Current streak:{' '}
            <Text color="claude" bold>
              {allTimeStats.streaks.currentStreak}
            </Text>{' '}
            {allTimeStats.streaks.currentStreak === 1 ? 'day' : 'days'}
          </Text>
        </Box>
      </Box>

      <Box marginTop={1}>
        <Text wrap="truncate">
          Input <Text color="claude">{formatNumber(totals.input)}</Text>
          {' · '}Output{' '}
          <Text color="claude">{formatNumber(totals.output)}</Text>
          {' · '}Cache read{' '}
          <Text color="claude">{formatNumber(totals.cacheRead)}</Text>
          {' · '}Cache write{' '}
          <Text color="claude">{formatNumber(totals.cacheWrite)}</Text>
        </Text>
      </Box>

      {factoid && (
        <Box marginTop={1}>
          <Text color="suggestion">{factoid}</Text>
        </Box>
      )}
    </Box>
  )
}

async function handleScreenshot(
  stats: ClaudeCodeStats,
  activeTab: SubTab,
  setStatus: (status: string | null) => void,
): Promise<void> {
  setStatus('copying…')

  const success = await copyStatsScreenshot(stats, activeTab)

  setStatus(success ? 'copied!' : 'copy failed')

  setTimeout(setStatus, 2000, null)
}

function ModelsTab({
  stats,
  dateRange,
  isLoading,
}: {
  stats: ClaudeCodeStats
  dateRange: StatsDateRange
  isLoading: boolean
}): React.ReactNode {
  const { headerFocused, focusHeader } = useTabHeaderFocus()
  const [scrollOffset, setScrollOffset] = useState(0)
  const { columns: terminalWidth } = useTerminalSize()
  const VISIBLE_MODELS = 4 // Show 4 models at a time (2 per column)

  const {
    modelEntries,
    totalTokens,
    chartOutput,
    leftModels,
    rightModels,
    canScrollUp,
    canScrollDown,
    showScrollHint,
  } = getModelsTabModel({
    stats,
    terminalWidth,
    scrollOffset,
    visibleModelsCount: VISIBLE_MODELS,
  })

  useInput(
    (_input, key) => {
      if (
        key.downArrow &&
        scrollOffset < modelEntries.length - VISIBLE_MODELS
      ) {
        setScrollOffset(prev =>
          Math.min(prev + 2, modelEntries.length - VISIBLE_MODELS),
        )
      }
      if (key.upArrow) {
        if (scrollOffset > 0) {
          setScrollOffset(prev => Math.max(prev - 2, 0))
        } else {
          focusHeader()
        }
      }
    },
    { isActive: !headerFocused },
  )

  if (modelEntries.length === 0) {
    return (
      <Box>
        <Text color="subtle">No model usage data available</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" marginTop={1}>
      {chartOutput && (
        <Box flexDirection="column" marginBottom={1}>
          <Text bold>Tokens per Day</Text>
          <Ansi>{chartOutput.chart}</Ansi>
          <Text color="subtle">{chartOutput.xAxisLabels}</Text>
          <Box>
            {chartOutput.legend.map((item, i) => (
              <Text key={item.model}>
                {i > 0 ? ' · ' : ''}
                <Ansi>{item.coloredBullet}</Ansi> {item.model}
              </Text>
            ))}
          </Box>
        </Box>
      )}

      <DateRangeSelector dateRange={dateRange} isLoading={isLoading} />

      {/* Model breakdown - two columns with fixed width */}
      <Box flexDirection="row" gap={4}>
        <Box flexDirection="column" width={36}>
          {leftModels.map(([model, usage]) => (
            <ModelEntry
              key={model}
              model={model}
              usage={usage}
              totalTokens={totalTokens}
            />
          ))}
        </Box>
        <Box flexDirection="column" width={36}>
          {rightModels.map(([model, usage]) => (
            <ModelEntry
              key={model}
              model={model}
              usage={usage}
              totalTokens={totalTokens}
            />
          ))}
        </Box>
      </Box>

      {showScrollHint && (
        <Box marginTop={1}>
          <Text color="subtle">
            {canScrollUp ? figures.arrowUp : ' '}{' '}
            {canScrollDown ? figures.arrowDown : ' '} {scrollOffset + 1}-
            {Math.min(scrollOffset + VISIBLE_MODELS, modelEntries.length)} of{' '}
            {modelEntries.length} models (↑↓ to scroll)
          </Text>
        </Box>
      )}
    </Box>
  )
}

type ModelEntryProps = {
  model: string
  usage: {
    inputTokens: number
    outputTokens: number
    cacheReadInputTokens: number
  }
  totalTokens: number
}

function ModelEntry({
  model,
  usage,
  totalTokens,
}: ModelEntryProps): React.ReactNode {
  const percentage = getModelTokenPercentage(usage, totalTokens)

  return (
    <Box flexDirection="column">
      <Text>
        {figures.bullet} <Text bold>{renderModelName(model)}</Text>{' '}
        <Text color="subtle">({percentage}%)</Text>
      </Text>
      <Text color="subtle">
        {'  '}In: {formatNumber(usage.inputTokens)} · Out:{' '}
        {formatNumber(usage.outputTokens)}
      </Text>
    </Box>
  )
}
