import chalk from 'chalk'
import figures from 'figures'
import React, { useMemo } from 'react'
import { Ansi, Box, color, Text, useTheme } from '../../ink.js'
import { useAppState } from '../../state/AppState.js'
import { permissionModeTitle } from '../../utils/permissions/PermissionMode.js'
import type {
  PermissionDecision,
  PermissionDecisionReason,
} from '../../utils/permissions/PermissionResult.js'
import { extractRules } from '../../utils/permissions/PermissionUpdate.js'
import type { PermissionUpdate } from '../../utils/permissions/PermissionUpdateSchema.js'
import { permissionRuleValueToString } from '../../utils/permissions/permissionRuleParser.js'
import {
  decisionReasonDisplayString,
  extractSuggestedDirectories,
  extractSuggestedMode,
  getSuggestionData,
  getUnreachableRulesForDecision,
} from './permissionDecisionViewModel.js'

type PermissionDecisionInfoItemProps = {
  title?: string
  decisionReason: PermissionDecisionReason
}

function PermissionDecisionInfoItem({
  title,
  decisionReason,
}: PermissionDecisionInfoItemProps): React.ReactNode {
  const [theme] = useTheme()

  function formatDecisionReason(): React.ReactNode {
    switch (decisionReason.type) {
      case 'subcommandResults':
        return (
          <Box flexDirection="column">
            {Array.from(decisionReason.reasons.entries()).map(
              ([subcommand, result]) => {
                const icon =
                  result.behavior === 'allow'
                    ? color('success', theme)(figures.tick)
                    : color('error', theme)(figures.cross)
                return (
                  <Box flexDirection="column" key={subcommand}>
                    <Text>
                      {icon} {subcommand}
                    </Text>
                    {result.decisionReason !== undefined &&
                      result.decisionReason.type !== 'subcommandResults' && (
                        <Text>
                          <Text dimColor>
                            {'  '}⎿{'  '}
                          </Text>
                          <Ansi>
                            {decisionReasonDisplayString(result.decisionReason)}
                          </Ansi>
                        </Text>
                      )}
                    {result.behavior === 'ask' && (
                      <SuggestedRules suggestions={result.suggestions} />
                    )}
                  </Box>
                )
              },
            )}
          </Box>
        )
      default:
        return (
          <Text>
            <Ansi>{decisionReasonDisplayString(decisionReason)}</Ansi>
          </Text>
        )
    }
  }

  return (
    <Box flexDirection="column">
      {title && <Text>{title}</Text>}
      {formatDecisionReason()}
    </Box>
  )
}

function SuggestedRules({
  suggestions,
}: {
  suggestions: PermissionUpdate[] | undefined
}): React.ReactNode {
  const rules = extractRules(suggestions)
  if (rules.length === 0) return null
  return (
    <Text>
      <Text dimColor>
        {'  '}⎿{'  '}
      </Text>
      Suggested rules:{' '}
      <Ansi>
        {rules
          .map(rule => chalk.bold(permissionRuleValueToString(rule)))
          .join(', ')}
      </Ansi>
    </Text>
  )
}

type Props = {
  permissionResult: PermissionDecision
  toolName?: string // Filter unreachable rules to this tool
}

function SuggestionDisplay({
  suggestions,
  width,
}: {
  suggestions: PermissionUpdate[] | undefined
  width: number
}): React.ReactNode {
  if (!suggestions || suggestions.length === 0) {
    return (
      <Box flexDirection="row">
        <Box justifyContent="flex-end" minWidth={width}>
          <Text dimColor>Suggestions </Text>
        </Box>
        <Text>None</Text>
      </Box>
    )
  }

  const rules = extractRules(suggestions)
  const directories = extractSuggestedDirectories(suggestions)
  const mode = extractSuggestedMode(suggestions)

  if (rules.length === 0 && directories.length === 0 && !mode) {
    return (
      <Box flexDirection="row">
        <Box justifyContent="flex-end" minWidth={width}>
          <Text dimColor>Suggestion </Text>
        </Box>
        <Text>None</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Box justifyContent="flex-end" minWidth={width}>
          <Text dimColor>Suggestions </Text>
        </Box>
        <Text> </Text>
      </Box>

      {rules.length > 0 && (
        <Box flexDirection="row">
          <Box justifyContent="flex-end" minWidth={width}>
            <Text dimColor> Rules </Text>
          </Box>
          <Box flexDirection="column">
            {rules.map((rule, index) => (
              <Text key={index}>
                {figures.bullet} {permissionRuleValueToString(rule)}
              </Text>
            ))}
          </Box>
        </Box>
      )}

      {directories.length > 0 && (
        <Box flexDirection="row">
          <Box justifyContent="flex-end" minWidth={width}>
            <Text dimColor> Directories </Text>
          </Box>
          <Box flexDirection="column">
            {directories.map((dir, index) => (
              <Text key={index}>
                {figures.bullet} {dir}
              </Text>
            ))}
          </Box>
        </Box>
      )}

      {mode && (
        <Box flexDirection="row">
          <Box justifyContent="flex-end" minWidth={width}>
            <Text dimColor> Mode </Text>
          </Box>
          <Text>{permissionModeTitle(mode)}</Text>
        </Box>
      )}
    </Box>
  )
}

export function PermissionDecisionDebugInfo({
  permissionResult,
  toolName,
}: Props): React.ReactNode {
  const toolPermissionContext = useAppState(s => s.toolPermissionContext)
  const decisionReason = permissionResult.decisionReason
  const suggestions = getSuggestionData(permissionResult)

  const unreachableRules = useMemo(
    () =>
      getUnreachableRulesForDecision({
        toolPermissionContext,
        toolName,
        suggestions,
      }),
    [toolPermissionContext, toolName, suggestions],
  )

  const WIDTH = 10

  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Box justifyContent="flex-end" minWidth={WIDTH}>
          <Text dimColor>Behavior </Text>
        </Box>
        <Text>{permissionResult.behavior}</Text>
      </Box>
      {permissionResult.behavior !== 'allow' && (
        <Box flexDirection="row">
          <Box justifyContent="flex-end" minWidth={WIDTH}>
            <Text dimColor>Message </Text>
          </Box>
          <Text>{permissionResult.message}</Text>
        </Box>
      )}
      <Box flexDirection="row">
        <Box justifyContent="flex-end" minWidth={WIDTH}>
          <Text dimColor>Reason </Text>
        </Box>
        {decisionReason === undefined ? (
          <Text>undefined</Text>
        ) : (
          <PermissionDecisionInfoItem decisionReason={decisionReason} />
        )}
      </Box>
      <SuggestionDisplay suggestions={suggestions} width={WIDTH} />
      {unreachableRules.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          <Text color="warning">
            {figures.warning} Unreachable Rules ({unreachableRules.length})
          </Text>
          {unreachableRules.map((u, i) => (
            <Box key={i} flexDirection="column" marginLeft={2}>
              <Text color="warning">
                {permissionRuleValueToString(u.rule.ruleValue)}
              </Text>
              <Text dimColor>
                {'  '}
                {u.reason}
              </Text>
              <Text dimColor>
                {'  '}Fix: {u.fix}
              </Text>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}
