import React, { useEffect, useMemo, useState } from 'react'
import { useClaudeAiLimits } from 'src/services/claudeAiLimitsHook.js'
import { Box, Text } from 'src/ink.js'
import { MessageResponse } from '../MessageResponse.js'
import { buildRateLimitMessageModel } from './rateLimitMessageModel.js'

export { getUpsellMessage } from './rateLimitMessageModel.js'

type RateLimitMessageProps = {
  text: string
  onOpenRateLimitOptions?: () => void
}

export function RateLimitMessage({
  text,
  onOpenRateLimitOptions,
}: RateLimitMessageProps): React.ReactNode {
  const [hasOpenedInteractiveMenu, setHasOpenedInteractiveMenu] =
    useState(false)

  const claudeAiLimits = useClaudeAiLimits()

  const model = useMemo(
    () =>
      buildRateLimitMessageModel({
        claudeAiLimits,
        hasOpenedInteractiveMenu,
        canOpenOptions: Boolean(onOpenRateLimitOptions),
      }),
    [claudeAiLimits, hasOpenedInteractiveMenu, onOpenRateLimitOptions],
  )

  useEffect(() => {
    if (model.shouldAutoOpenRateLimitOptionsMenu) {
      setHasOpenedInteractiveMenu(true)
      onOpenRateLimitOptions?.()
    }
  }, [model.shouldAutoOpenRateLimitOptionsMenu, onOpenRateLimitOptions])

  const upsell = model.upsellMessage ? (
    <Text dimColor>{model.upsellMessage}</Text>
  ) : null

  return (
    <MessageResponse>
      <Box flexDirection="column">
        <Text color="error">{text}</Text>
        {hasOpenedInteractiveMenu ? null : upsell}
      </Box>
    </MessageResponse>
  )
}
