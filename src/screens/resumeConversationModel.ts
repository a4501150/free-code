import * as coordinatorModeModule from '../coordinator/coordinatorMode.js'
import type { AppState } from '../state/AppStateStore.js'
import type { AgentColorName } from '../tools/AgentTool/agentColorManager.js'
import type { AgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'
import type { AgentDefinitionsResult } from '../tools/AgentTool/loadAgentsDir.js'
import type { LogOption } from '../types/logs.js'
import type { Message } from '../types/message.js'
import { checkCrossProjectResume } from '../utils/crossProjectResume.js'
import { loadConversationForResume } from '../utils/conversationRecovery.js'
import type { FileHistorySnapshot } from '../utils/fileHistory.js'
import { gracefulShutdownSync } from '../utils/gracefulShutdown.js'
import { logError } from '../utils/log.js'
import { createSystemMessage } from '../utils/messages.js'
import {
  adoptResumedSessionAtStartup,
  checkResumeSessionOwnership,
  computeStandaloneAgentContext,
  ResumeCancelledError,
  type ResumeSessionConflict,
  restoreAgentFromSession,
} from '../utils/sessionRestore.js'
import { saveMode } from '../utils/sessionStorage.js'
import { updateSessionName } from '../utils/concurrentSessions.js'
import type { ContentReplacementRecord } from '../utils/toolResultStorage.js'
import type { ResumeSessionConflictChoice } from '../components/ResumeSessionConflictDialog.js'
import { readAttachDescriptor } from '../server/descriptor.js'

export { agenticSessionSearch } from '../utils/agenticSessionSearch.js'
export {
  buildCrossProjectResumeMessage,
  copyCrossProjectCommand,
  exitResumeProcess,
  filterResumeConversationLogs,
  loadResumeWorktreePaths,
  parsePrIdentifier,
} from '../utils/resumeFlowModel.js'

export type ResumedConversationUiData = {
  messages: Message[]
  fileHistorySnapshots?: FileHistorySnapshot[]
  contentReplacements?: ContentReplacementRecord[]
  agentName?: string
  agentColor?: AgentColorName
  mainThreadAgentDefinition?: AgentDefinition
}

export function isConflictHolderAttachable(
  holders: ResumeSessionConflict['holders'],
): boolean {
  return holders[0] ? readAttachDescriptor(holders[0].pid).ok : false
}

export async function resumeConversationFromLog({
  log,
  forkSession,
  mainThreadAgentDefinition,
  agentDefinitions,
  requestOwnershipChoice,
  onJoin,
  updateAppState,
}: {
  log: LogOption
  forkSession?: boolean
  mainThreadAgentDefinition?: AgentDefinition
  agentDefinitions: AgentDefinitionsResult
  requestOwnershipChoice: (
    conflict: ResumeSessionConflict,
  ) => Promise<ResumeSessionConflictChoice>
  onJoin: (pid: number) => void
  updateAppState: (updater: (prev: AppState) => AppState) => void
}): Promise<ResumedConversationUiData | null> {
  // Adopting a session another live process already holds makes both append
  // to one transcript and share every store keyed on the session ID. Asked
  // inside the loader, before it copies anything or runs a resume hook.
  let effectiveForkSession = !!forkSession
  try {
    const result = await loadConversationForResume(log, undefined, {
      beforeResumeSideEffects: async ({ sessionId }) => {
        if (effectiveForkSession) return
        const conflict = await checkResumeSessionOwnership(sessionId)
        if (!conflict) return
        const choice = await requestOwnershipChoice(conflict)
        if (choice === 'cancel') {
          gracefulShutdownSync(1)
          throw new ResumeCancelledError()
        }
        if (choice === 'join') {
          const holderPid = conflict.holders[0]?.pid
          if (holderPid) {
            onJoin(holderPid)
            throw new ResumeCancelledError()
          }
        }
        if (choice === 'fork') effectiveForkSession = true
      },
    })
    if (!result) {
      throw new Error('Failed to load conversation')
    }

    const warning = coordinatorModeModule.matchSessionMode(result.mode)
    if (warning) {
      // The agent registry no longer depends on the mode (coordinator mode
      // runs the normal registry), so a mode switch needs no agent refresh.
      result.messages.push(createSystemMessage(warning, 'warning'))
    }

    await adoptResumedSessionAtStartup(result, {
      fork: effectiveForkSession,
      ...(log.fullPath ? { transcriptPath: log.fullPath } : {}),
    })

    const { agentDefinition: resolvedAgentDef } = restoreAgentFromSession(
      result.agentSetting,
      mainThreadAgentDefinition,
      agentDefinitions,
    )
    updateAppState(prev => ({ ...prev, agent: resolvedAgentDef?.agentType }))

    saveMode(
      coordinatorModeModule.isCoordinatorMode() ? 'coordinator' : 'normal',
    )

    const standaloneAgentContext = computeStandaloneAgentContext(
      result.agentName,
      result.agentColor,
    )
    if (standaloneAgentContext) {
      updateAppState(prev => ({ ...prev, standaloneAgentContext }))
    }
    void updateSessionName(result.agentName)

    return {
      messages: result.messages,
      fileHistorySnapshots: result.fileHistorySnapshots,
      contentReplacements: result.contentReplacements,
      agentName: result.agentName,
      agentColor: (result.agentColor === 'default'
        ? undefined
        : result.agentColor) as AgentColorName | undefined,
      mainThreadAgentDefinition: resolvedAgentDef,
    }
  } catch (e) {
    // The user declined; shutdown is already under way.
    if (e instanceof ResumeCancelledError) return null
    logError(e as Error)
    throw e
  }
}
