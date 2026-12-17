import { plot as asciichart } from 'asciichart'
import chalk from 'chalk'
import figures from 'figures'
import stripAnsi from 'strip-ansi'
import { applyColor } from '../ink/colorize.js'
import { stringWidth as getStringWidth } from '../ink/stringWidth.js'
import type { Color } from '../ink/styles.js'
import { formatDuration, formatNumber } from '../utils/format.js'
import { generateHeatmap } from '../utils/heatmap.js'
import { renderModelName } from '../utils/model/model.js'
import { copyAnsiToClipboard } from '../utils/screenshotClipboard.js'
import {
  aggregateClaudeCodeStatsForRange,
  type ClaudeCodeStats,
  type DailyModelTokens,
  type StatsDateRange,
  safeUsage,
} from '../utils/stats.js'
import { resolveThemeSetting } from '../utils/systemTheme.js'
import { getTheme, themeColorToAnsi } from '../utils/theme.js'
import { getInitialSettings } from '../utils/settings/settings.js'

export const SUB_TABS = ['Overview', 'Models'] as const
export type StatsSubTab = (typeof SUB_TABS)[number]

export type StatsResult =
  | { type: 'success'; data: ClaudeCodeStats }
  | { type: 'error'; message: string }
  | { type: 'empty' }

export type StatsModelEntry = [string, ClaudeCodeStats['modelUsage'][string]]

export const DATE_RANGE_LABELS: Record<StatsDateRange, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  all: 'All time',
}

export const DATE_RANGE_ORDER: StatsDateRange[] = ['all', '7d', '30d']

export function getNextDateRange(current: StatsDateRange): StatsDateRange {
  const currentIndex = DATE_RANGE_ORDER.indexOf(current)
  return DATE_RANGE_ORDER[(currentIndex + 1) % DATE_RANGE_ORDER.length]!
}

/**
 * Creates a stats loading promise that never rejects.
 * Always loads all-time stats for the heatmap.
 */
export function loadAllTimeStats(): Promise<StatsResult> {
  return aggregateClaudeCodeStatsForRange('all')
    .then((data): StatsResult => {
      if (!data || data.totalSessions === 0) {
        return { type: 'empty' }
      }
      return { type: 'success', data }
    })
    .catch((err): StatsResult => {
      const message =
        err instanceof Error ? err.message : 'Failed to load stats'
      return { type: 'error', message }
    })
}

export function getModelEntries(stats: ClaudeCodeStats): StatsModelEntry[] {
  return Object.entries(stats.modelUsage).sort(
    ([, a], [, b]) =>
      b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens),
  )
}

export function getTotalTokens(modelEntries: StatsModelEntry[]): number {
  return modelEntries.reduce(
    (sum, [, usage]) => sum + usage.inputTokens + usage.outputTokens,
    0,
  )
}

export function getUsageTotals(modelEntries: StatsModelEntry[]): {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
} {
  return modelEntries.reduce(
    (acc, [, usage]) => {
      const usageTotals = safeUsage(usage)
      return {
        input: acc.input + usageTotals.inputTokens,
        output: acc.output + usageTotals.outputTokens,
        cacheRead: acc.cacheRead + usageTotals.cacheReadInputTokens,
        cacheWrite: acc.cacheWrite + usageTotals.cacheCreationInputTokens,
      }
    },
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  )
}

export function getRangeDays(
  dateRange: StatsDateRange,
  totalDays: number,
): number {
  return dateRange === '7d' ? 7 : dateRange === '30d' ? 30 : totalDays
}

export function formatPeakDay(dateStr: string): string {
  const date = new Date(dateStr)
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export function renderActivityHeatmap(
  dailyActivity: ClaudeCodeStats['dailyActivity'],
  terminalWidth: number,
): string {
  return generateHeatmap(dailyActivity, { terminalWidth })
}

// Famous books and their approximate token counts (words * ~1.3)
// Sorted by tokens ascending for comparison logic
const BOOK_COMPARISONS = [
  { name: 'The Little Prince', tokens: 22000 },
  { name: 'The Old Man and the Sea', tokens: 35000 },
  { name: 'A Christmas Carol', tokens: 37000 },
  { name: 'Animal Farm', tokens: 39000 },
  { name: 'Fahrenheit 451', tokens: 60000 },
  { name: 'The Great Gatsby', tokens: 62000 },
  { name: 'Slaughterhouse-Five', tokens: 64000 },
  { name: 'Brave New World', tokens: 83000 },
  { name: 'The Catcher in the Rye', tokens: 95000 },
  { name: "Harry Potter and the Philosopher's Stone", tokens: 103000 },
  { name: 'The Hobbit', tokens: 123000 },
  { name: '1984', tokens: 123000 },
  { name: 'To Kill a Mockingbird', tokens: 130000 },
  { name: 'Pride and Prejudice', tokens: 156000 },
  { name: 'Dune', tokens: 244000 },
  { name: 'Moby-Dick', tokens: 268000 },
  { name: 'Crime and Punishment', tokens: 274000 },
  { name: 'A Game of Thrones', tokens: 381000 },
  { name: 'Anna Karenina', tokens: 468000 },
  { name: 'Don Quixote', tokens: 520000 },
  { name: 'The Lord of the Rings', tokens: 576000 },
  { name: 'The Count of Monte Cristo', tokens: 603000 },
  { name: 'Les Misérables', tokens: 689000 },
  { name: 'War and Peace', tokens: 730000 },
]

// Time equivalents for session durations
const TIME_COMPARISONS = [
  { name: 'a TED talk', minutes: 18 },
  { name: 'an episode of The Office', minutes: 22 },
  { name: 'listening to Abbey Road', minutes: 47 },
  { name: 'a yoga class', minutes: 60 },
  { name: 'a World Cup soccer match', minutes: 90 },
  { name: 'a half marathon (average time)', minutes: 120 },
  { name: 'the movie Inception', minutes: 148 },
  { name: 'watching Titanic', minutes: 195 },
  { name: 'a transatlantic flight', minutes: 420 },
  { name: 'a full night of sleep', minutes: 480 },
]

export function generateFunFactoid(
  stats: ClaudeCodeStats,
  totalTokens: number,
): string {
  const factoids: string[] = []

  if (totalTokens > 0) {
    const matchingBooks = BOOK_COMPARISONS.filter(
      book => totalTokens >= book.tokens,
    )

    for (const book of matchingBooks) {
      const times = totalTokens / book.tokens
      if (times >= 2) {
        factoids.push(
          `You've used ~${Math.floor(times)}x more tokens than ${book.name}`,
        )
      } else {
        factoids.push(`You've used the same number of tokens as ${book.name}`)
      }
    }
  }

  if (stats.longestSession) {
    const sessionMinutes = stats.longestSession.duration / (1000 * 60)
    for (const comparison of TIME_COMPARISONS) {
      const ratio = sessionMinutes / comparison.minutes
      if (ratio >= 2) {
        factoids.push(
          `Your longest session is ~${Math.floor(ratio)}x longer than ${comparison.name}`,
        )
      }
    }
  }

  if (factoids.length === 0) {
    return ''
  }
  const randomIndex = Math.floor(Math.random() * factoids.length)
  return factoids[randomIndex]!
}

export type ChartLegend = {
  model: string
  coloredBullet: string // Pre-colored bullet using chalk
}

export type ChartOutput = {
  chart: string
  legend: ChartLegend[]
  xAxisLabels: string
}

export function generateTokenChart(
  dailyTokens: DailyModelTokens[],
  models: string[],
  terminalWidth: number,
): ChartOutput | null {
  if (dailyTokens.length < 2 || models.length === 0) {
    return null
  }

  // Y-axis labels take about 6 characters, plus some padding
  // Cap at ~52 to align with heatmap width (1 year of data)
  const yAxisWidth = 7
  const availableWidth = terminalWidth - yAxisWidth
  const chartWidth = Math.min(52, Math.max(20, availableWidth))

  let recentData: DailyModelTokens[]
  if (dailyTokens.length >= chartWidth) {
    // More data than space: take most recent N days
    recentData = dailyTokens.slice(-chartWidth)
  } else {
    // Less data than space: expand by repeating each point
    const repeatCount = Math.floor(chartWidth / dailyTokens.length)
    recentData = []
    for (const day of dailyTokens) {
      for (let i = 0; i < repeatCount; i++) {
        recentData.push(day)
      }
    }
  }

  const theme = getTheme(
    resolveThemeSetting(getInitialSettings().theme ?? 'dark'),
  )
  const colors = [
    themeColorToAnsi(theme.suggestion),
    themeColorToAnsi(theme.success),
    themeColorToAnsi(theme.warning),
  ]

  const series: number[][] = []
  const legend: ChartLegend[] = []

  // Only show top 3 models to keep chart readable
  const topModels = models.slice(0, 3)

  for (let i = 0; i < topModels.length; i++) {
    const model = topModels[i]!
    const data = recentData.map(day => day.tokensByModel[model] || 0)

    if (data.some(v => v > 0)) {
      series.push(data)
      const bulletColors = [theme.suggestion, theme.success, theme.warning]
      legend.push({
        model: renderModelName(model),
        coloredBullet: applyColor(
          figures.bullet,
          bulletColors[i % bulletColors.length] as Color,
        ),
      })
    }
  }

  if (series.length === 0) {
    return null
  }

  const chart = asciichart(series, {
    height: 8,
    colors: colors.slice(0, series.length),
    format: (x: number) => {
      let label: string
      if (x >= 1_000_000) {
        label = (x / 1_000_000).toFixed(1) + 'M'
      } else if (x >= 1_000) {
        label = (x / 1_000).toFixed(0) + 'k'
      } else {
        label = x.toFixed(0)
      }
      return label.padStart(6)
    },
  })

  const xAxisLabels = generateXAxisLabels(
    recentData,
    recentData.length,
    yAxisWidth,
  )

  return { chart, legend, xAxisLabels }
}

export function generateXAxisLabels(
  data: DailyModelTokens[],
  _chartWidth: number,
  yAxisOffset: number,
): string {
  if (data.length === 0) return ''

  // Show 3-4 date labels evenly spaced, but leave room for last label
  const numLabels = Math.min(4, Math.max(2, Math.floor(data.length / 8)))
  // Don't use the very last position - leave room for the label text
  const usableLength = data.length - 6 // Reserve ~6 chars for last label (e.g., "Dec 7")
  const step = Math.floor(usableLength / (numLabels - 1)) || 1

  const labelPositions: { pos: number; label: string }[] = []

  for (let i = 0; i < numLabels; i++) {
    const idx = Math.min(i * step, data.length - 1)
    const date = new Date(data[idx]!.date)
    const label = date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    })
    labelPositions.push({ pos: idx, label })
  }

  let result = ' '.repeat(yAxisOffset)
  let currentPos = 0

  for (const { pos, label } of labelPositions) {
    const spaces = Math.max(1, pos - currentPos)
    result += ' '.repeat(spaces) + label
    currentPos = pos + label.length
  }

  return result
}

export async function copyStatsScreenshot(
  stats: ClaudeCodeStats,
  activeTab: StatsSubTab,
): Promise<boolean> {
  const ansiText = renderStatsToAnsi(stats, activeTab)
  const result = await copyAnsiToClipboard(ansiText)
  return result.success
}

export function renderStatsToAnsi(
  stats: ClaudeCodeStats,
  activeTab: StatsSubTab,
): string {
  const lines: string[] = []

  if (activeTab === 'Overview') {
    lines.push(...renderOverviewToAnsi(stats))
  } else {
    lines.push(...renderModelsToAnsi(stats))
  }

  while (
    lines.length > 0 &&
    stripAnsi(lines[lines.length - 1]!).trim() === ''
  ) {
    lines.pop()
  }

  // Add "/stats" right-aligned on the last line
  if (lines.length > 0) {
    const lastLine = lines[lines.length - 1]!
    const lastLineLen = getStringWidth(lastLine)
    // Use known content widths based on layout:
    // Overview: two-column stats = COL2_START(40) + COL2_LABEL_WIDTH(18) + max_value(~12) = 70
    // Models: chart width = 80
    const contentWidth = activeTab === 'Overview' ? 70 : 80
    const statsLabel = '/stats'
    const padding = Math.max(2, contentWidth - lastLineLen - statsLabel.length)
    lines[lines.length - 1] =
      lastLine + ' '.repeat(padding) + chalk.gray(statsLabel)
  }

  return lines.join('\n')
}

function renderOverviewToAnsi(stats: ClaudeCodeStats): string[] {
  const lines: string[] = []
  const theme = getTheme(
    resolveThemeSetting(getInitialSettings().theme ?? 'dark'),
  )
  const h = (text: string) => applyColor(text, theme.claude as Color)

  // Two-column helper with fixed spacing
  // Column 1: label (18 chars) + value + padding to reach col 2
  // Column 2 starts at character position 40
  const COL1_LABEL_WIDTH = 18
  const COL2_START = 40
  const COL2_LABEL_WIDTH = 18

  const row = (l1: string, v1: string, l2: string, v2: string): string => {
    const label1 = (l1 + ':').padEnd(COL1_LABEL_WIDTH)
    const col1PlainLen = label1.length + v1.length

    const spaceBetween = Math.max(2, COL2_START - col1PlainLen)

    const label2 = (l2 + ':').padEnd(COL2_LABEL_WIDTH)

    return label1 + h(v1) + ' '.repeat(spaceBetween) + label2 + h(v2)
  }

  // Heatmap - use fixed width for screenshot (56 = 52 weeks + 4 for day labels)
  if (stats.dailyActivity.length > 0) {
    lines.push(generateHeatmap(stats.dailyActivity, { terminalWidth: 56 }))
    lines.push('')
  }

  const modelEntries = getModelEntries(stats)
  const favoriteModel = modelEntries[0]
  const totalTokens = getTotalTokens(modelEntries)
  const totals = getUsageTotals(modelEntries)

  if (favoriteModel) {
    lines.push(
      row(
        'Favorite model',
        renderModelName(favoriteModel[0]),
        'Total tokens',
        formatNumber(totalTokens),
      ),
    )
  }
  lines.push('')

  lines.push(
    row(
      'Sessions',
      formatNumber(stats.totalSessions),
      'Longest session',
      stats.longestSession
        ? formatDuration(stats.longestSession.duration)
        : 'N/A',
    ),
  )

  const currentStreakVal = `${stats.streaks.currentStreak} ${stats.streaks.currentStreak === 1 ? 'day' : 'days'}`
  const longestStreakVal = `${stats.streaks.longestStreak} ${stats.streaks.longestStreak === 1 ? 'day' : 'days'}`
  lines.push(
    row('Current streak', currentStreakVal, 'Longest streak', longestStreakVal),
  )

  const activeDaysVal = `${stats.activeDays}/${stats.totalDays}`
  const peakHourVal =
    stats.peakActivityHour !== null
      ? `${stats.peakActivityHour}:00-${stats.peakActivityHour + 1}:00`
      : 'N/A'
  lines.push(row('Active days', activeDaysVal, 'Peak hour', peakHourVal))

  lines.push(
    `Input ${h(formatNumber(totals.input))} · Output ${h(formatNumber(totals.output))} · Cache read ${h(formatNumber(totals.cacheRead))} · Cache write ${h(formatNumber(totals.cacheWrite))}`,
  )

  lines.push('')

  const factoid = generateFunFactoid(stats, totalTokens)
  lines.push(h(factoid))
  lines.push(chalk.gray(`Stats from the last ${stats.totalDays} days`))

  return lines
}

function renderModelsToAnsi(stats: ClaudeCodeStats): string[] {
  const lines: string[] = []

  const modelEntries = getModelEntries(stats)

  if (modelEntries.length === 0) {
    lines.push(chalk.gray('No model usage data available'))
    return lines
  }

  const favoriteModel = modelEntries[0]
  const totalTokens = getTotalTokens(modelEntries)

  const chartOutput = generateTokenChart(
    stats.dailyModelTokens,
    modelEntries.map(([model]) => model),
    80, // Fixed width for screenshot
  )

  if (chartOutput) {
    lines.push(chalk.bold('Tokens per Day'))
    lines.push(chartOutput.chart)
    lines.push(chalk.gray(chartOutput.xAxisLabels))
    const legendLine = chartOutput.legend
      .map(item => `${item.coloredBullet} ${item.model}`)
      .join(' · ')
    lines.push(legendLine)
    lines.push('')
  }

  lines.push(
    `${figures.star} Favorite: ${chalk.magenta.bold(renderModelName(favoriteModel?.[0] || ''))} · ${figures.circle} Total: ${chalk.magenta(formatNumber(totalTokens))} tokens`,
  )
  lines.push('')

  // Model breakdown - only show top 3 for screenshot
  const topModels = modelEntries.slice(0, 3)
  for (const [model, usage] of topModels) {
    const modelTokens = usage.inputTokens + usage.outputTokens
    const percentage = ((modelTokens / totalTokens) * 100).toFixed(1)
    lines.push(
      `${figures.bullet} ${chalk.bold(renderModelName(model))} ${chalk.gray(`(${percentage}%)`)}`,
    )
    lines.push(
      chalk.dim(
        `  In: ${formatNumber(usage.inputTokens)} · Out: ${formatNumber(usage.outputTokens)}`,
      ),
    )
  }

  return lines
}

export function getModelTokenPercentage(
  usage: { inputTokens: number; outputTokens: number },
  totalTokens: number,
): string {
  const modelTokens = usage.inputTokens + usage.outputTokens
  return ((modelTokens / totalTokens) * 100).toFixed(1)
}

export function getModelsTabModel({
  stats,
  terminalWidth,
  scrollOffset,
  visibleModelsCount,
}: {
  stats: ClaudeCodeStats
  terminalWidth: number
  scrollOffset: number
  visibleModelsCount: number
}) {
  const modelEntries = getModelEntries(stats)
  const totalTokens = getTotalTokens(modelEntries)
  const chartOutput = generateTokenChart(
    stats.dailyModelTokens,
    modelEntries.map(([model]) => model),
    terminalWidth,
  )
  const visibleModels = modelEntries.slice(
    scrollOffset,
    scrollOffset + visibleModelsCount,
  )
  const midpoint = Math.ceil(visibleModels.length / 2)
  return {
    modelEntries,
    totalTokens,
    chartOutput,
    leftModels: visibleModels.slice(0, midpoint),
    rightModels: visibleModels.slice(midpoint),
    canScrollUp: scrollOffset > 0,
    canScrollDown: scrollOffset < modelEntries.length - visibleModelsCount,
    showScrollHint: modelEntries.length > visibleModelsCount,
  }
}
