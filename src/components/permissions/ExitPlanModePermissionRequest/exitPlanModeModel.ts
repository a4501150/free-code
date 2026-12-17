import { feature } from 'bun:bundle'
import type { UUID } from 'crypto'
import {
  getSdkBetas,
  getSessionId,
  isSessionPersistenceDisabled,
  setHasExitedPlanMode,
  setNeedsAutoModeExitAttachment,
  setNeedsPlanModeExitAttachment,
} from '../../../bootstrap/state.js'
import { generateSessionName } from '../../../commands/rename/generateSessionName.js'
import type { AppState } from '../../../state/AppStateStore.js'
import { AGENT_TOOL_NAME } from '../../../tools/AgentTool/constants.js'
import {
  calculateContextPercentages,
  getContextWindowForModel,
} from '../../../utils/context.js'
import type { PastedContent } from '../../../utils/config.js'
import { getExternalEditor } from '../../../utils/editor.js'
import { getDisplayPath } from '../../../utils/file.js'
import { toIDEDisplayName } from '../../../utils/ide.js'
import { logError } from '../../../utils/log.js'
import { createUserMessage } from '../../../utils/messages.js'
import {
  getMainLoopModel,
  getRuntimeMainLoopModel,
} from '../../../utils/model/model.js'
import * as autoModeStateNs from '../../../utils/permissions/autoModeState.js'
import {
  type PermissionMode,
  toExternalPermissionMode,
} from '../../../utils/permissions/PermissionMode.js'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'
import {
  isAutoModeGateEnabled,
  restoreDangerousPermissions,
  stripDangerousPermissionsForAutoMode,
} from '../../../utils/permissions/permissionSetup.js'
import { getPlan, getPlanFilePath } from '../../../utils/plans.js'
import {
  getCurrentSessionTitle,
  getTranscriptPath,
  saveAgentName,
  saveCustomTitle,
} from '../../../utils/sessionStorage.js'
import { getSettings_DEPRECATED } from '../../../utils/settings/settings.js'
import type {
  DomainBase64Source,
  DomainUserImageBlock,
} from '../../../types/domain.js'
import { maybeResizeAndDownsampleImageBlock } from '../../../utils/imageResizer.js'

export type PlanResponseValue =
  | 'yes-bypass-permissions'
  | 'yes-accept-edits'
  | 'yes-accept-edits-keep-context'
  | 'yes-default-keep-context'
  | 'yes-resume-auto-mode'
  | 'yes-auto-clear-context'
  | 'no'

export function buildPermissionUpdates(
  mode: PermissionMode,
): PermissionUpdate[] {
  return [
    {
      type: 'setMode',
      mode: toExternalPermissionMode(mode),
      destination: 'session',
    },
  ]
}

/**
 * Auto-name the session from the plan content when the user accepts a plan,
 * if they haven't already named it via /rename or --name. Fire-and-forget.
 * Mirrors /rename: kebab-case name, updates the prompt-border badge.
 */
export function autoNameSessionFromPlan(
  plan: string,
  setAppState: (updater: (prev: AppState) => AppState) => void,
  isClearContext: boolean,
): void {
  if (
    isSessionPersistenceDisabled() ||
    getSettings_DEPRECATED()?.cleanupPeriodDays === 0
  ) {
    return
  }
  // On clear-context, the current session is about to be abandoned — its
  // title (which may have been set by a PRIOR auto-name) is irrelevant.
  // Checking it would make the feature self-defeating after first use.
  if (!isClearContext && getCurrentSessionTitle(getSessionId())) return
  void generateSessionName(
    // generateSessionName tail-slices to the last 1000 chars (correct for
    // conversations, where recency matters). Plans front-load the goal and
    // end with testing steps — head-slice so Haiku sees the summary.
    [createUserMessage({ content: plan.slice(0, 1000) })],
    new AbortController().signal,
  )
    .then(async result => {
      // On clear-context acceptance, regenerateSessionId() has run by now —
      // this intentionally names the NEW execution session. Do not "fix" by
      // capturing sessionId once; that would name the abandoned planning session.
      if (!result.ok || getCurrentSessionTitle(getSessionId())) return
      const name = result.name
      const sessionId = getSessionId() as UUID
      const fullPath = getTranscriptPath()
      await saveCustomTitle(sessionId, name, fullPath, 'auto')
      await saveAgentName(sessionId, name, fullPath, 'auto')
      setAppState(prev => {
        if (prev.standaloneAgentContext?.name === name) return prev
        return {
          ...prev,
          standaloneAgentContext: { ...prev.standaloneAgentContext, name },
        }
      })
    })
    .catch(logError)
}

export function getPlanContextUsedPercent(
  usage:
    | {
        input_tokens: number
        cache_creation_input_tokens?: number | null
        cache_read_input_tokens?: number | null
      }
    | undefined,
  permissionMode: PermissionMode,
): number | null {
  if (!usage) return null
  const runtimeModel = getRuntimeMainLoopModel({
    permissionMode,
    mainLoopModel: getMainLoopModel(),
    exceeds200kTokens: false,
  })
  const contextWindowSize = getContextWindowForModel(
    runtimeModel,
    getSdkBetas(),
  )
  const { used } = calculateContextPercentages(
    {
      input_tokens: usage.input_tokens,
      cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
      cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    },
    contextWindowSize,
  )
  return used
}

export function resolvePlanDialogData(wirePlan?: {
  filePath: string
  content: string
}): {
  planFilePath: string
  initialPlan: string
  isEmpty: boolean
} {
  const planFilePath = wirePlan?.filePath ?? getPlanFilePath()
  // Get the raw plan to check if it's empty (caller-supplied when the wire
  // tray carries it; local disk otherwise)
  const rawPlan = wirePlan ? wirePlan.content : getPlan()
  const isEmpty = !rawPlan || rawPlan.trim() === ''
  const initialPlan =
    rawPlan ?? 'No plan found. Please write your plan to the plan file first.'
  return { planFilePath, initialPlan, isEmpty }
}

export function getPlanEditorDisplayInfo(planFilePath: string): {
  editorName: string | null
  displayPath: string | null
} {
  const editor = getExternalEditor()
  return {
    editorName: editor ? toIDEDisplayName(editor) : null,
    displayPath: planFilePath ? getDisplayPath(planFilePath) : null,
  }
}

export function deactivateAutoModeForPlanExit(
  setAppState: (updater: (prev: AppState) => AppState) => void,
): void {
  autoModeStateNs.setAutoModeActive(false)
  setNeedsAutoModeExitAttachment(true)
  setAppState(prev => ({
    ...prev,
    toolPermissionContext: {
      ...restoreDangerousPermissions(prev.toolPermissionContext),
      prePlanMode: undefined,
    },
  }))
}

export function activateAutoModeForPlanExit(
  setAppState: (updater: (prev: AppState) => AppState) => void,
): void {
  setHasExitedPlanMode(true)
  setNeedsPlanModeExitAttachment(true)
  autoModeStateNs.setAutoModeActive(true)
  setAppState(prev => ({
    ...prev,
    toolPermissionContext: stripDangerousPermissionsForAutoMode({
      ...prev.toolPermissionContext,
      mode: 'auto',
      prePlanMode: undefined,
    }),
  }))
}

export function markPlanModeExited(): void {
  setHasExitedPlanMode(true)
  setNeedsPlanModeExitAttachment(true)
}

export function isGoingToAutoMode(value: PlanResponseValue): boolean {
  return (
    (value === 'yes-resume-auto-mode' || value === 'yes-auto-clear-context') &&
    isAutoModeGateEnabled()
  )
}

export function shouldActivateAutoForResume(value: PlanResponseValue): boolean {
  return value === 'yes-resume-auto-mode' && isAutoModeGateEnabled()
}

export function resolvePlanImplementationMode(value: PlanResponseValue): {
  mode: PermissionMode
  shouldActivateAutoMode: boolean
} {
  if (value === 'yes-bypass-permissions') {
    return { mode: 'bypassPermissions', shouldActivateAutoMode: false }
  }
  if (value === 'yes-accept-edits') {
    return { mode: 'acceptEdits', shouldActivateAutoMode: false }
  }
  if (value === 'yes-auto-clear-context' && isAutoModeGateEnabled()) {
    // REPL's processInitialMessage handles stripDangerousPermissions + mode,
    // but does NOT set autoModeActive. Gate-off falls through to 'default'.
    return { mode: 'auto', shouldActivateAutoMode: true }
  }
  return { mode: 'default', shouldActivateAutoMode: false }
}

export function resolveKeepContextMode(
  value: PlanResponseValue,
  isBypassPermissionsModeAvailable: boolean,
): PermissionMode | undefined {
  switch (value) {
    case 'yes-accept-edits-keep-context':
      return isBypassPermissionsModeAvailable
        ? 'bypassPermissions'
        : 'acceptEdits'
    case 'yes-default-keep-context':
      return 'default'
    case 'yes-resume-auto-mode':
      return 'default'
    default:
      return undefined
  }
}

export function resolveStandardMode(
  value: PlanResponseValue,
): PermissionMode | undefined {
  if (value === 'yes-bypass-permissions') return 'bypassPermissions'
  if (value === 'yes-accept-edits') return 'acceptEdits'
  return undefined
}

export function applyPlanImplementationMessage({
  setAppState,
  currentPlan,
  mode,
  acceptFeedback,
}: {
  setAppState: (updater: (prev: AppState) => AppState) => void
  currentPlan: string
  mode: PermissionMode
  acceptFeedback: string | undefined
}): void {
  // Capture the transcript path before context is cleared (session ID will be regenerated)
  const transcriptPath = getTranscriptPath()
  const transcriptHint = `\n\nIf you need specific details from before exiting plan mode (like exact code snippets, error messages, or content you generated), read the full transcript at: ${transcriptPath}`

  const feedbackSuffix = acceptFeedback
    ? `\n\nUser feedback on this plan: ${acceptFeedback}`
    : ''

  // Branch-level feature gate: when VERIFY_PLAN is off at build time, Bun
  // folds this to the non-verify template and DCEs the long verification
  // instruction literal out of the bundle.
  const content = feature('VERIFY_PLAN')
    ? `Implement the following plan:\n\n${currentPlan}\n\nIMPORTANT: When you have finished implementing the plan, you MUST call the "VerifyPlanExecution" tool directly (NOT the ${AGENT_TOOL_NAME} tool or an agent) to trigger background verification.${transcriptHint}${feedbackSuffix}`
    : `Implement the following plan:\n\n${currentPlan}${transcriptHint}${feedbackSuffix}`

  setAppState(prev => ({
    ...prev,
    initialMessage: {
      message: {
        ...createUserMessage({ content }),
        planContent: currentPlan,
      },
      clearContext: true,
      mode,
    },
  }))
}

export async function buildPlanExitImageBlocks(
  imageAttachments: PastedContent[],
): Promise<DomainUserImageBlock[] | undefined> {
  if (imageAttachments.length === 0) return undefined
  return Promise.all(
    imageAttachments.map(async img => {
      const block = {
        type: 'image',
        source: {
          type: 'base64',
          media_type: (img.mediaType ||
            'image/png') as DomainBase64Source['media_type'],
          data: img.content,
        },
      } as DomainUserImageBlock
      const resized = await maybeResizeAndDownsampleImageBlock(
        block as Parameters<typeof maybeResizeAndDownsampleImageBlock>[0],
      )
      return resized.block as DomainUserImageBlock
    }),
  )
}
