import * as React from 'react'
import { Markdown } from 'src/components/Markdown.js'
import { MessageResponse } from 'src/components/MessageResponse.js'
import { RejectedPlanMessage } from 'src/components/messages/UserToolResultMessage/RejectedPlanMessage.js'
import { BLACK_CIRCLE } from 'src/constants/figures.js'
import { getModeColor } from 'src/utils/permissions/PermissionMode.js'
import { Box, Text } from '../../ink.js'
import type { ToolProgressData } from '../../Tool.js'
import type { ProgressMessage } from '../../types/message.js'
import { getDisplayPath } from '../../utils/file.js'
import { getPlan } from '../../utils/plans.js'
import type { ThemeName } from '../../utils/theme.js'
import type { Output } from './ExitPlanModeTool.js'

export function renderToolUseMessage(): React.ReactNode {
  return null
}

export function renderToolResultMessage(
  output: Output,
  _progressMessagesForMessage: ProgressMessage<ToolProgressData>[],
  { theme: _theme }: { theme: ThemeName },
): React.ReactNode {
  const { plan, filePath } = output
  const isEmpty = !plan || plan.trim() === ''
  const displayPath = filePath ? getDisplayPath(filePath) : ''

  // Simplified message for empty plans
  if (isEmpty) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Box flexDirection="row">
          <Text color={getModeColor('plan')}>{BLACK_CIRCLE}</Text>
          <Text> Exited plan mode</Text>
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" marginTop={1}>
      <Box flexDirection="row">
        <Text color={getModeColor('plan')}>{BLACK_CIRCLE}</Text>
        <Text> User approved Free Code&apos;s plan</Text>
      </Box>
      <MessageResponse>
        <Box flexDirection="column">
          {filePath && (
            <Text dimColor>Plan saved to: {displayPath} · /plan to edit</Text>
          )}
          <Markdown>{plan}</Markdown>
        </Box>
      </MessageResponse>
    </Box>
  )
}

export function renderToolUseRejectedMessage(
  { plan }: { plan?: string },
  { theme: _theme }: { theme: ThemeName },
): React.ReactNode {
  const planContent = plan ?? getPlan() ?? 'No plan found'

  return (
    <Box flexDirection="column">
      <RejectedPlanMessage plan={planContent} />
    </Box>
  )
}
