import * as React from 'react'
import { useEffect, useState } from 'react'
import { formatModelUsageLine, type ModelUsageRow } from 'src/cost-tracker.js'
import type { Message } from 'src/types/message.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import { Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import type {
  ExtraUsage,
  RateLimit,
  Utilization,
} from '../../services/api/usage.js'
import {
  formatDuration,
  formatNumber,
  formatResetText,
  formatTokensPerSecond,
} from '../../utils/format.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { Byline } from '../design-system/Byline.js'
import { ProgressBar } from '../design-system/ProgressBar.js'
import {
  buildUsageLimits,
  getExtraUsageDisplayModel,
  getModelUsageBlockData,
  getSessionUsageData,
  loadUtilizationData,
} from './usageModel.js'

type LimitBarProps = {
  title: string
  limit: RateLimit
  maxWidth: number
  showTimeInReset?: boolean
  extraSubtext?: string
}

function LimitBar({
  title,
  limit,
  maxWidth,
  showTimeInReset = true,
  extraSubtext,
}: LimitBarProps): React.ReactNode {
  const { utilization, resets_at } = limit
  if (utilization === null) {
    return null
  }

  const usedText = `${Math.floor(utilization)}% used`

  let subtext: string | undefined
  if (resets_at) {
    subtext = `Resets ${formatResetText(resets_at, true, showTimeInReset)}`
  }

  if (extraSubtext) {
    if (subtext) {
      subtext = `${extraSubtext} · ${subtext}`
    } else {
      subtext = extraSubtext
    }
  }

  const maxBarWidth = 50
  const usedLabelSpace = 12
  if (maxWidth >= maxBarWidth + usedLabelSpace) {
    return (
      <Box flexDirection="column">
        <Text bold>{title}</Text>
        <Box flexDirection="row" gap={1}>
          <ProgressBar
            ratio={utilization / 100}
            width={maxBarWidth}
            fillColor="rate_limit_fill"
            emptyColor="rate_limit_empty"
          />
          <Text>{usedText}</Text>
        </Box>
        {subtext && <Text dimColor>{subtext}</Text>}
      </Box>
    )
  } else {
    return (
      <Box flexDirection="column">
        <Text>
          <Text bold>{title}</Text>
          {subtext && (
            <>
              <Text> </Text>
              <Text dimColor>· {subtext}</Text>
            </>
          )}
        </Text>
        <ProgressBar
          ratio={utilization / 100}
          width={maxWidth}
          fillColor="rate_limit_fill"
          emptyColor="rate_limit_empty"
        />
        <Text>{usedText}</Text>
      </Box>
    )
  }
}

const SESSION_LABEL_WIDTH = 23
// Indent + label width for rows nested under a "Usage by model" block header.
const MODEL_BLOCK_INDENT = '  '
const MODEL_ROW_LABEL_WIDTH = 14

function SessionRow({
  label,
  value,
}: {
  label: string
  value: React.ReactNode
}): React.ReactNode {
  return (
    <Text>
      {(label + ':').padEnd(SESSION_LABEL_WIDTH)}
      {value}
    </Text>
  )
}

function ModelRow({
  label,
  value,
  dim = false,
}: {
  label: string
  value: React.ReactNode
  dim?: boolean
}): React.ReactNode {
  const row = (
    <Text>
      {MODEL_BLOCK_INDENT}
      {(label + ':').padEnd(MODEL_ROW_LABEL_WIDTH)}
      {value}
    </Text>
  )
  return dim ? <Text dimColor>{row}</Text> : row
}

function ModelUsageBlock({
  row,
  messages,
}: {
  row: ModelUsageRow
  messages: Message[]
}): React.ReactNode {
  const { stats, cacheLine } = getModelUsageBlockData(row, messages)

  return (
    <Box flexDirection="column">
      <Text>
        {MODEL_BLOCK_INDENT}
        {row.displayName} ({row.modelIds.join(', ')})
      </Text>
      <ModelRow label="Usage" value={formatModelUsageLine(row).trimStart()} />
      {row.prefillTokensPerSecond !== undefined && (
        <ModelRow
          label="Prefill"
          value={`${formatTokensPerSecond(row.prefillTokensPerSecond)} avg`}
        />
      )}
      {row.tokensPerSecond !== undefined && (
        <ModelRow
          label="Decode"
          value={`${formatTokensPerSecond(row.tokensPerSecond)} avg`}
        />
      )}
      {stats.decodeMs > 0 && (
        <ModelRow
          label="Decode detail"
          dim
          value={`${formatNumber(stats.outputTokens)} out decoded in ${formatDuration(stats.decodeMs)}`}
        />
      )}
      {cacheLine && <Text dimColor>{MODEL_BLOCK_INDENT + cacheLine}</Text>}
    </Box>
  )
}

function SessionSection({
  messages,
}: {
  messages: Message[]
}): React.ReactNode {
  const {
    linesAdded,
    linesRemoved,
    usageRows,
    totalCostDisplay,
    hasUnknownModelCost,
    totalAPIDuration,
    totalDuration,
  } = getSessionUsageData()
  const costDisplay = (
    <>
      {totalCostDisplay}
      {hasUnknownModelCost ? (
        <Text dimColor>
          {' '}
          (costs may be inaccurate due to usage of unknown models)
        </Text>
      ) : null}
    </>
  )

  return (
    <Box flexDirection="column">
      <Text bold>Session</Text>
      <SessionRow label="Total cost" value={costDisplay} />
      <SessionRow
        label="Total duration (API)"
        value={formatDuration(totalAPIDuration)}
      />
      <SessionRow
        label="Total duration (wall)"
        value={formatDuration(totalDuration)}
      />
      <SessionRow
        label="Total code changes"
        value={`${linesAdded} ${linesAdded === 1 ? 'line' : 'lines'} added, ${linesRemoved} ${linesRemoved === 1 ? 'line' : 'lines'} removed`}
      />
      <Text>Usage by model:</Text>
      {usageRows.length === 0 ? (
        <SessionRow
          label="Usage"
          value="0 input, 0 output, 0 cache read, 0 cache write"
        />
      ) : (
        usageRows.map(row => (
          <ModelUsageBlock
            key={row.displayName}
            row={row}
            messages={messages}
          />
        ))
      )}
    </Box>
  )
}
export function Usage({ messages }: { messages: Message[] }): React.ReactNode {
  const [utilization, setUtilization] = useState<Utilization | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const { columns } = useTerminalSize()

  const availableWidth = columns - 2 // 2 for screen padding
  const maxWidth = Math.min(availableWidth, 80)

  const loadUtilization = React.useCallback(async () => {
    setIsLoading(true)
    setError(null)
    const outcome = await loadUtilizationData()
    setUtilization(outcome.utilization)
    setError(outcome.error)
    setIsLoading(false)
  }, [])

  useEffect(() => {
    void loadUtilization()
  }, [loadUtilization])

  useKeybinding(
    'settings:retry',
    () => {
      void loadUtilization()
    },
    { context: 'Settings', isActive: !!error && !isLoading },
  )

  let subscriptionContent: React.ReactNode = null
  if (error) {
    subscriptionContent = (
      <Box flexDirection="column" gap={1}>
        <Text color="error">Error: {error}</Text>
        <Text dimColor>
          <Byline>
            <ConfigurableShortcutHint
              action="settings:retry"
              context="Settings"
              description="retry"
            />
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Settings"
              description="cancel"
            />
          </Byline>
        </Text>
      </Box>
    )
  } else if (!utilization) {
    subscriptionContent = <Text dimColor>Loading usage data…</Text>
  } else {
    const limits = buildUsageLimits(utilization)

    subscriptionContent = (
      <Box flexDirection="column" gap={1}>
        {limits.some(({ limit }) => limit) || (
          <Text dimColor>
            Subscription usage is only shown when logged in to a supported
            provider.
          </Text>
        )}

        {limits.map(
          ({ title, limit }) =>
            limit && (
              <LimitBar
                key={title}
                title={title}
                limit={limit}
                maxWidth={maxWidth}
              />
            ),
        )}

        {utilization.extra_usage && (
          <ExtraUsageSection
            extraUsage={utilization.extra_usage}
            maxWidth={maxWidth}
          />
        )}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={1} width="100%">
      <SessionSection messages={messages} />
      {subscriptionContent}
      <Text dimColor>
        <ConfigurableShortcutHint
          action="confirm:no"
          context="Settings"
          description="cancel"
        />
      </Text>
    </Box>
  )
}

type ExtraUsageSectionProps = {
  extraUsage: ExtraUsage
  maxWidth: number
}

const EXTRA_USAGE_SECTION_TITLE = 'Extra usage'

function ExtraUsageSection({
  extraUsage,
  maxWidth,
}: ExtraUsageSectionProps): React.ReactNode {
  const model = getExtraUsageDisplayModel(extraUsage)

  if (!model.visible) {
    return false
  }

  if (model.kind === 'disabled') {
    if (model.hintEnabled) {
      return (
        <Box flexDirection="column">
          <Text bold>{EXTRA_USAGE_SECTION_TITLE}</Text>
          <Text dimColor>Extra usage not enabled · /extra-usage to enable</Text>
        </Box>
      )
    }

    return null
  }

  if (model.kind === 'unlimited') {
    return (
      <Box flexDirection="column">
        <Text bold>{EXTRA_USAGE_SECTION_TITLE}</Text>
        <Text dimColor>Unlimited</Text>
      </Box>
    )
  }

  return (
    <LimitBar
      title={EXTRA_USAGE_SECTION_TITLE}
      limit={{
        utilization: model.utilization,
        resets_at: model.resetsAt,
      }}
      showTimeInReset={false}
      extraSubtext={model.extraSubtext}
      maxWidth={maxWidth}
    />
  )
}
