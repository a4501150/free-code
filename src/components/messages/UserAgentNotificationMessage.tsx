import type { DomainUserTextBlock } from '../../types/domain.js'
import * as React from 'react'
import { BLACK_CIRCLE } from '../../constants/figures.js'
import { Box, Text, type TextProps } from '../../ink.js'
import {
  STATUS_TAG,
  SUMMARY_TAG,
  SYSTEM_REMINDER_TAG,
  TASK_NOTIFICATION_TAG,
  TASK_TYPE_TAG,
} from '../../constants/xml.js'
import { extractTag } from '../../utils/messages.js'
import { unescapeXml } from '../../utils/xml.js'
import { MessageResponse } from '../MessageResponse.js'

type Props = {
  addMargin: boolean
  param: DomainUserTextBlock
  verbose: boolean
  showInjectedContext: boolean
}

// Exported for tests: renders strip color in non-TTY, so the mapping is
// tested directly rather than through ANSI output.
export function getStatusColor(
  status: string | null,
  taskType: string | null,
): TextProps['color'] {
  switch (status) {
    case 'completed':
      return 'success'
    case 'failed':
      return 'error'
    case 'killed':
      return 'warning'
    default:
      // Statusless notices are progress pings. Monitor pings report new
      // output worth reading (the shell stall ping warns about a likely
      // hang, so it stays neutral).
      return taskType === 'monitor' ? 'success' : 'text'
  }
}

export function UserAgentNotificationMessage({
  addMargin,
  param: { text },
  verbose,
  showInjectedContext,
}: Props): React.ReactNode {
  // <summary> holds XML-escaped text (renderTaskNotificationBlock escapes it
  // so metachars in descriptions can't inject tags) — unescape for display.
  const summary = unescapeXml(extractTag(text, SUMMARY_TAG) ?? '')
  const status = extractTag(text, STATUS_TAG)
  const taskType = extractTag(text, TASK_TYPE_TAG)?.trim() ?? null
  const color = getStatusColor(status, taskType)

  // The notification's own fields (task id, output file, usage, result) are
  // the injected detail; the summary line stays the collapsed form so the
  // default appearance is unchanged.
  const body = showInjectedContext
    ? // Legacy rows self-wrap in <task-notification>; unified rows put the
      // detail directly in the system-reminder body.
      extractTag(text, TASK_NOTIFICATION_TAG)?.trim() ||
      extractTag(text, SYSTEM_REMINDER_TAG)?.trim() ||
      null
    : null

  if (!summary && !body) return null

  return (
    <Box flexDirection="column" marginTop={addMargin ? 1 : 0}>
      <Text>
        <Text color={color}>{BLACK_CIRCLE}</Text>{' '}
        {summary ?? 'Task notification'}
      </Text>
      {body && verbose && (
        <MessageResponse>
          <Text dimColor wrap="wrap">
            {body}
          </Text>
        </MessageResponse>
      )}
    </Box>
  )
}
