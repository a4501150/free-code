import * as React from 'react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import {
  type Notification,
  useNotifications,
} from 'src/context/notifications.js'

import { useAppState } from 'src/state/AppState.js'
import type { VerificationStatus } from '../../hooks/useApiKeyVerification.js'
import { useIdeConnectionStatus } from '../../hooks/useIdeConnectionStatus.js'
import type { IDESelection } from '../../types/ide.js'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import { Box, Text } from '../../ink.js'
import { useClaudeAiLimits } from '../../services/claudeAiLimitsHook.js'
import type { MCPServerConnection } from '../../services/mcp/types.js'
import type { Message } from '../../types/message.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { IdeStatusIndicator } from '../IdeStatusIndicator.js'
import { MemoryUsageIndicator } from '../MemoryUsageIndicator.js'
import { SentryErrorBoundary } from '../SentryErrorBoundary.js'
import { TokenWarning } from '../TokenWarning.js'
import {
  canShowNotLoggedIn,
  canShowTokenUsage,
  getApiKeyHelperSlowLabel,
  getExternalEditorHintDescriptor,
  getExternalEditorHintState,
  getSubscriptionFlags,
  getTokenUsage,
  isApiKeyHelperConfigured,
  isTokenWarningDisplayed,
  registerEnvHookNotifications,
} from './notificationsModel.js'

export const FOOTER_TEMPORARY_STATUS_TIMEOUT = 5000

type Props = {
  apiKeyStatus: VerificationStatus
  debug: boolean
  verbose: boolean
  messages: Message[]
  ideSelection: IDESelection | undefined
  mcpClients?: MCPServerConnection[]
  isInputWrapped?: boolean
  isNarrow?: boolean
}

export function Notifications({
  apiKeyStatus,
  debug,
  verbose,
  messages,
  ideSelection,
  mcpClients,
  isInputWrapped = false,
  isNarrow = false,
}: Props): ReactNode {
  const tokenUsage = useMemo(() => getTokenUsage(messages), [messages])

  // AppState-sourced model — same source as API requests. getMainLoopModel()
  // re-reads freecode.json on every call, so another session's /model write
  // would leak into this session's display (anthropics/claude-code#37596).
  const mainLoopModel = useMainLoopModel()
  const isShowingCompactMessage = isTokenWarningDisplayed(
    tokenUsage,
    mainLoopModel,
  )
  const { status: ideStatus } = useIdeConnectionStatus(mcpClients)
  const notifications = useAppState(s => s.notifications)
  const { addNotification, removeNotification } = useNotifications()
  const claudeAiLimits = useClaudeAiLimits()

  // Register env hook notifier for CwdChanged/FileChanged feedback
  useEffect(
    () => registerEnvHookNotifications(addNotification),
    [addNotification],
  )

  const { isTeamOrEnterprise } = getSubscriptionFlags()

  const isInOverageMode = claudeAiLimits.isUsingOverage

  const externalEditorHint = getExternalEditorHintState({
    isInputWrapped,
    isShowingCompactMessage,
    apiKeyStatus,
  })

  useEffect(() => {
    if (externalEditorHint.show && externalEditorHint.editorDisplayName) {
      const hint = getExternalEditorHintDescriptor(
        externalEditorHint.editorDisplayName,
      )
      addNotification({
        key: hint.key,
        jsx: (
          <Text dimColor>
            <ConfigurableShortcutHint
              action={hint.action}
              context={hint.context}
              description={hint.description}
            />
          </Text>
        ),
        priority: hint.priority,
        timeoutMs: hint.timeoutMs,
      })
    } else {
      removeNotification('external-editor-hint')
    }
  }, [
    externalEditorHint.show,
    externalEditorHint.editorDisplayName,
    addNotification,
    removeNotification,
  ])

  return (
    <SentryErrorBoundary>
      <Box
        flexDirection="column"
        alignItems={isNarrow ? 'flex-start' : 'flex-end'}
        flexShrink={0}
        overflowX="hidden"
      >
        <NotificationContent
          ideSelection={ideSelection}
          mcpClients={mcpClients}
          notifications={notifications}
          isInOverageMode={isInOverageMode ?? false}
          isTeamOrEnterprise={isTeamOrEnterprise}
          apiKeyStatus={apiKeyStatus}
          debug={debug}
          verbose={verbose}
          tokenUsage={tokenUsage}
          mainLoopModel={mainLoopModel}
          isShowingCompactMessage={isShowingCompactMessage}
        />
      </Box>
    </SentryErrorBoundary>
  )
}

function NotificationContent({
  ideSelection,
  mcpClients,
  notifications,
  isInOverageMode,
  isTeamOrEnterprise,
  apiKeyStatus,
  debug,
  verbose,
  tokenUsage,
  mainLoopModel,
  isShowingCompactMessage,
}: {
  ideSelection: IDESelection | undefined
  mcpClients?: MCPServerConnection[]
  notifications: {
    current: Notification | null
    queue: Notification[]
  }
  isInOverageMode: boolean
  isTeamOrEnterprise: boolean
  apiKeyStatus: VerificationStatus
  debug: boolean
  verbose: boolean
  tokenUsage: number
  mainLoopModel: string
  isShowingCompactMessage: boolean
}): ReactNode {
  // Poll apiKeyHelper inflight state to show slow-helper notice.
  // Gated on configuration — most users never set apiKeyHelper, so the
  // effect is a no-op for them (no interval allocated).
  const [apiKeyHelperSlow, setApiKeyHelperSlow] = useState<string | null>(null)
  useEffect(() => {
    if (!isApiKeyHelperConfigured()) return
    const interval = setInterval(
      (setSlow: React.Dispatch<React.SetStateAction<string | null>>) => {
        const next = getApiKeyHelperSlowLabel()
        setSlow(prev => (next === prev ? prev : next))
      },
      1000,
      setApiKeyHelperSlow,
    )
    return () => clearInterval(interval)
  }, [])

  const isBriefOnly = useAppState(s => s.isBriefOnly)

  return (
    <>
      <IdeStatusIndicator ideSelection={ideSelection} mcpClients={mcpClients} />
      {notifications.current &&
        ('jsx' in notifications.current ? (
          <Text wrap="truncate" key={notifications.current.key}>
            {notifications.current.jsx}
          </Text>
        ) : (
          <Text
            color={notifications.current.color}
            dimColor={!notifications.current.color}
            wrap="truncate"
          >
            {notifications.current.text}
          </Text>
        ))}
      {isInOverageMode && !isTeamOrEnterprise && (
        <Box>
          <Text dimColor wrap="truncate">
            Now using extra usage
          </Text>
        </Box>
      )}
      {apiKeyHelperSlow && (
        <Box>
          <Text color="warning" wrap="truncate">
            apiKeyHelper is taking a while{' '}
          </Text>
          <Text dimColor wrap="truncate">
            ({apiKeyHelperSlow})
          </Text>
        </Box>
      )}
      {canShowNotLoggedIn(apiKeyStatus) && (
        <Box>
          <Text color="error" wrap="truncate">
            Not logged in · Run /login
          </Text>
        </Box>
      )}
      {debug && (
        <Box>
          <Text color="warning" wrap="truncate">
            Debug mode
          </Text>
        </Box>
      )}
      {canShowTokenUsage({ apiKeyStatus, verbose }) && (
        <Box>
          <Text dimColor wrap="truncate">
            {tokenUsage} tokens
          </Text>
        </Box>
      )}
      {!isBriefOnly && (
        <TokenWarning tokenUsage={tokenUsage} model={mainLoopModel} />
      )}
      <MemoryUsageIndicator />
    </>
  )
}
