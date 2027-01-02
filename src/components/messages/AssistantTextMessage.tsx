import type {
  DomainTimeoutInfo,
  DomainUserTextBlock,
} from '../../types/domain.js'
import React, { useContext } from 'react'
import { BLACK_CIRCLE } from '../../constants/figures.js'
import { Box, NoSelect, Text } from '../../ink.js'
import { CtrlOToExpand } from '../CtrlOToExpand.js'
import { InterruptedByUser } from '../InterruptedByUser.js'
import { Markdown } from '../Markdown.js'
import { MessageResponse } from '../MessageResponse.js'
import { MessageActionsSelectedContext } from '../messageActions.js'
import { classifyAssistantText } from './assistantTextModel.js'
import { RateLimitMessage } from './RateLimitMessage.js'

type Props = {
  param: DomainUserTextBlock
  addMargin: boolean
  shouldShowDot: boolean
  verbose: boolean
  width?: number | string
  onOpenRateLimitOptions?: () => void
  timeout?: DomainTimeoutInfo
  errorDetails?: string
}

export function AssistantTextMessage({
  param: { text },
  addMargin,
  shouldShowDot,
  verbose,
  onOpenRateLimitOptions,
  timeout,
  errorDetails,
}: Props): React.ReactNode {
  const isSelected = useContext(MessageActionsSelectedContext)
  const model = classifyAssistantText(text, verbose, timeout, errorDetails)

  switch (model.kind) {
    case 'empty':
      return null

    case 'rate-limit':
      return (
        <RateLimitMessage
          text={text}
          onOpenRateLimitOptions={onOpenRateLimitOptions}
        />
      )

    case 'user-abort':
      return (
        <MessageResponse height={1}>
          <InterruptedByUser />
        </MessageResponse>
      )

    case 'custom-off-switch':
      return (
        <MessageResponse>
          <Box flexDirection="column" gap={1}>
            <Text color="error">
              We are experiencing high demand for Opus 4.
            </Text>
            <Text>
              To continue immediately, use /model to switch to{' '}
              {model.defaultModelName} and continue coding.
            </Text>
          </Box>
        </MessageResponse>
      )

    case 'api-error':
      return (
        <MessageResponse>
          <Box flexDirection="column">
            <Text color="error">{model.text}</Text>
            {model.truncated && <CtrlOToExpand />}
          </Box>
        </MessageResponse>
      )

    case 'error-text':
      return (
        <MessageResponse height={model.height}>
          <Text color="error">{model.text}</Text>
        </MessageResponse>
      )

    case 'markdown':
      return (
        <Box
          alignItems="flex-start"
          flexDirection="row"
          justifyContent="space-between"
          marginTop={addMargin ? 1 : 0}
          width="100%"
          backgroundColor={isSelected ? 'messageActionsBackground' : undefined}
        >
          <Box flexDirection="row">
            {shouldShowDot && (
              <NoSelect fromLeftEdge minWidth={2}>
                <Text color={isSelected ? 'suggestion' : 'text'}>
                  {BLACK_CIRCLE}
                </Text>
              </NoSelect>
            )}
            <Box flexDirection="column">
              <Markdown>{text}</Markdown>
            </Box>
          </Box>
        </Box>
      )
  }
}
