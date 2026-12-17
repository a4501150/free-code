import { extraUsage as extraUsageCommand } from 'src/commands/extra-usage/index.js'
import {
  formatCost,
  getModelLatencyStats,
  getModelUsageRows,
  getTotalAPIDuration,
  getTotalCost,
  getTotalDuration,
  getTotalLinesAdded,
  getTotalLinesRemoved,
  hasUnknownModelCost,
  type ModelLatencyStats,
  type ModelUsageRow,
} from 'src/cost-tracker.js'
import {
  computePromptCacheSummary,
  filterMessagesForModelCache,
  formatPromptCacheLine,
} from 'src/services/api/promptCacheStats.js'
import type { Message } from 'src/types/message.js'
import { getSubscriptionType } from 'src/utils/auth.js'
import {
  fetchUtilization,
  type ExtraUsage,
  type RateLimit,
  type Utilization,
} from '../../services/api/usage.js'
import { logError } from '../../utils/log.js'
import { jsonStringify } from '../../utils/slowOperations.js'

export async function loadUtilizationData(): Promise<{
  utilization: Utilization | null
  error: string | null
}> {
  try {
    return { utilization: await fetchUtilization(), error: null }
  } catch (err) {
    logError(err as Error)
    const axiosError = err as { response?: { data?: unknown } }
    const responseBody = axiosError.response?.data
      ? jsonStringify(axiosError.response.data)
      : undefined
    return {
      utilization: null,
      error: responseBody
        ? `Failed to load usage data: ${responseBody}`
        : 'Failed to load usage data',
    }
  }
}

export type UsageLimitEntry = {
  title: string
  limit: RateLimit | null | undefined
}

export function buildUsageLimits(utilization: Utilization): UsageLimitEntry[] {
  // Only Max and Team plans have a Sonnet limit that differs from the weekly
  // limit (see rateLimitMessages.ts). For other plans the bar is redundant.
  // Show for null (unknown plan) to stay consistent with rateLimitMessages.ts,
  // which labels it "Sonnet limit" in that case.
  const subscriptionType = getSubscriptionType()
  const showSonnetBar =
    subscriptionType === 'max' ||
    subscriptionType === 'team' ||
    subscriptionType === null

  return [
    { title: 'Current session', limit: utilization.five_hour },
    { title: 'Current week (all models)', limit: utilization.seven_day },
    ...(showSonnetBar
      ? [
          {
            title: 'Current week (Sonnet only)',
            limit: utilization.seven_day_sonnet,
          },
        ]
      : []),
  ]
}

export function getSessionUsageData() {
  return {
    linesAdded: getTotalLinesAdded(),
    linesRemoved: getTotalLinesRemoved(),
    usageRows: getModelUsageRows(),
    totalCostDisplay: formatCost(getTotalCost()),
    hasUnknownModelCost: hasUnknownModelCost(),
    totalAPIDuration: getTotalAPIDuration(),
    totalDuration: getTotalDuration(),
  }
}

export function getModelUsageBlockData(
  row: ModelUsageRow,
  messages: Message[],
): {
  stats: { decodeMs: number; outputTokens: number }
  cacheLine: string | null
} {
  const decode = getModelLatencyStats()
  const stats = row.modelIds
    .map(id => decode[id])
    .filter((s): s is ModelLatencyStats => s !== undefined)
    .reduce(
      (acc, s) => ({
        decodeMs: acc.decodeMs + s.decodeMs,
        outputTokens: acc.outputTokens + s.outputTokens,
      }),
      { decodeMs: 0, outputTokens: 0 },
    )
  // Cache stats for this block only: main-thread records from this block's
  // models (plus compaction boundaries), so the line under the header describes
  // exactly that block without turning compactions into false misses.
  const blockMessages = filterMessagesForModelCache(messages, row.modelIds)
  const cacheSummary = computePromptCacheSummary(blockMessages)
  const cacheLine = cacheSummary
    ? formatPromptCacheLine(cacheSummary, Date.now(), 'Prompt cache')
    : null
  return { stats, cacheLine }
}

export type ExtraUsageDisplayModel =
  | { visible: false }
  | { visible: true; kind: 'disabled'; hintEnabled: boolean }
  | { visible: true; kind: 'unlimited' }
  | {
      visible: true
      kind: 'bar'
      utilization: number
      resetsAt: string
      extraSubtext: string
    }

export function getExtraUsageDisplayModel(
  extraUsage: ExtraUsage,
): ExtraUsageDisplayModel {
  const subscriptionType = getSubscriptionType()
  const isProOrMax = subscriptionType === 'pro' || subscriptionType === 'max'
  if (!isProOrMax) {
    // Only show to Pro and Max, consistent with claude.ai non-admin usage settings
    return { visible: false }
  }

  if (!extraUsage.is_enabled) {
    return {
      visible: true,
      kind: 'disabled',
      hintEnabled: extraUsageCommand.isEnabled(),
    }
  }

  if (extraUsage.monthly_limit === null) {
    return { visible: true, kind: 'unlimited' }
  }

  if (
    typeof extraUsage.used_credits !== 'number' ||
    typeof extraUsage.utilization !== 'number'
  ) {
    return { visible: false }
  }

  const formattedUsedCredits = formatCost(extraUsage.used_credits / 100, 2)
  const formattedMonthlyLimit = formatCost(extraUsage.monthly_limit / 100, 2)
  const now = new Date()
  const oneMonthReset = new Date(now.getFullYear(), now.getMonth() + 1, 1)

  return {
    visible: true,
    kind: 'bar',
    utilization: extraUsage.utilization,
    // Not applicable for enterprises, but for now we don't render this for them
    resetsAt: oneMonthReset.toISOString(),
    extraSubtext: `${formattedUsedCredits} / ${formattedMonthlyLimit} spent`,
  }
}
