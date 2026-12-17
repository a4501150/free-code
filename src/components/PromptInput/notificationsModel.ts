import type { Notification } from 'src/context/notifications.js'
import type { VerificationStatus } from '../../hooks/useApiKeyVerification.js'
import { calculateTokenWarningState } from '../../services/compact/autoCompact.js'
import type { Message } from '../../types/message.js'
import type { IDESelection } from '../../types/ide.js'
import {
  getApiKeyHelperElapsedMs,
  getConfiguredApiKeyHelper,
  getSubscriptionType,
} from '../../utils/auth.js'
import { getExternalEditor } from '../../utils/editor.js'
import { formatDuration } from '../../utils/format.js'
import { setEnvHookNotifier } from '../../utils/hooks/fileChangedWatcher.js'
import { toIDEDisplayName } from '../../utils/ide.js'
import { getMessagesAfterCompactBoundary } from '../../utils/messages.js'
import { tokenCountFromLastAPIResponse } from '../../utils/tokens.js'

export function getTokenUsage(messages: Message[]): number {
  const messagesForTokenCount = getMessagesAfterCompactBoundary(messages)
  return tokenCountFromLastAPIResponse(messagesForTokenCount)
}

export function isTokenWarningDisplayed(
  tokenUsage: number,
  mainLoopModel: string,
): boolean {
  return calculateTokenWarningState(tokenUsage, mainLoopModel)
    .isAboveWarningThreshold
}

export function getSubscriptionFlags(): { isTeamOrEnterprise: boolean } {
  const subscriptionType = getSubscriptionType()
  return {
    isTeamOrEnterprise:
      subscriptionType === 'team' || subscriptionType === 'enterprise',
  }
}

export function shouldShowIdeSelection(
  ideStatus: string,
  ideSelection: IDESelection | undefined,
): boolean {
  return (
    ideStatus === 'connected' &&
    Boolean(
      ideSelection?.filePath ||
      (ideSelection?.text && ideSelection.lineCount > 0),
    )
  )
}

export type ExternalEditorHintState = {
  show: boolean
  editor?: string
  editorDisplayName?: string
}

export function getExternalEditorHintState({
  isInputWrapped,
  isShowingCompactMessage,
  apiKeyStatus,
}: {
  isInputWrapped: boolean
  isShowingCompactMessage: boolean
  apiKeyStatus: VerificationStatus
}): ExternalEditorHintState {
  const editor = getExternalEditor()
  const show =
    isInputWrapped &&
    !isShowingCompactMessage &&
    apiKeyStatus !== 'invalid' &&
    apiKeyStatus !== 'missing' &&
    editor !== undefined
  return {
    show,
    editor,
    editorDisplayName:
      editor !== undefined ? toIDEDisplayName(editor) : undefined,
  }
}

export function getExternalEditorHintDescriptor(editorDisplayName: string): {
  key: string
  action: 'chat:externalEditor'
  context: 'Chat'
  description: string
  priority: 'immediate'
  timeoutMs: number
} {
  return {
    key: 'external-editor-hint',
    action: 'chat:externalEditor',
    context: 'Chat',
    description: `edit in ${editorDisplayName}`,
    priority: 'immediate',
    timeoutMs: 5000,
  }
}

export function isApiKeyHelperConfigured(): boolean {
  return Boolean(getConfiguredApiKeyHelper())
}

export function getApiKeyHelperSlowLabel(nowMs?: number): string | null {
  const ms = nowMs ?? getApiKeyHelperElapsedMs()
  return ms >= 10_000 ? formatDuration(ms) : null
}

export function registerEnvHookNotifications(
  addNotification: (notification: Notification) => void,
): () => void {
  setEnvHookNotifier((text, isError) => {
    addNotification({
      key: 'env-hook',
      text,
      color: isError ? 'error' : undefined,
      priority: isError ? 'medium' : 'low',
      timeoutMs: isError ? 8000 : 5000,
    })
  })
  return () => setEnvHookNotifier(null)
}

export function canShowTokenUsage({
  apiKeyStatus,
  verbose,
}: {
  apiKeyStatus: VerificationStatus
  verbose: boolean
}): boolean {
  return apiKeyStatus !== 'invalid' && apiKeyStatus !== 'missing' && verbose
}

export function canShowNotLoggedIn(apiKeyStatus: VerificationStatus): boolean {
  return apiKeyStatus === 'invalid' || apiKeyStatus === 'missing'
}
