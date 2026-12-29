import * as React from 'react'
import { useState } from 'react'
import { Box, Text } from 'src/ink.js'
import type { SystemAPIErrorMessage } from 'src/types/message.js'
import { useInterval } from 'usehooks-ts'
import { CtrlOToExpand } from '../CtrlOToExpand.js'
import { MessageResponse } from '../MessageResponse.js'
import {
  formatApiErrorMessageForDisplay,
  getApiTimeoutHint,
  isEarlyRetryHidden,
} from './systemApiErrorMessageModel.js'

type Props = {
  message: SystemAPIErrorMessage
  verbose: boolean
}

export function SystemAPIErrorMessage({
  message: { retryAttempt, error, retryInMs, maxRetries },
  verbose,
}: Props): React.ReactNode {
  // Hidden for early retries on external builds to avoid noise. Compute before
  // useInterval so we never register a timer that just drives a null render.
  const hidden = isEarlyRetryHidden(retryAttempt)

  const [countdownMs, setCountdownMs] = useState(0)
  const done = countdownMs >= retryInMs
  useInterval(
    () => setCountdownMs(ms => ms + 1000),
    hidden || done ? null : 1000,
  )

  if (hidden) {
    return null
  }

  const retryInSecondsLive = Math.max(
    0,
    Math.round((retryInMs - countdownMs) / 1000),
  )

  const formatted = formatApiErrorMessageForDisplay(error, verbose)
  const timeoutHint = getApiTimeoutHint(error.message)

  return (
    <MessageResponse>
      <Box flexDirection="column">
        <Text color="error">{formatted.text}</Text>
        {formatted.truncated && <CtrlOToExpand />}
        <Text dimColor>
          Retrying in {retryInSecondsLive}{' '}
          {retryInSecondsLive === 1 ? 'second' : 'seconds'}… (attempt{' '}
          {retryAttempt}/{maxRetries}){timeoutHint ?? ''}
        </Text>
      </Box>
    </MessageResponse>
  )
}
