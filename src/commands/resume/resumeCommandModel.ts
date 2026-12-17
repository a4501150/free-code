import chalk from 'chalk'
import type { UUID } from 'crypto'
import { getOriginalCwd, getSessionId } from '../../bootstrap/state.js'
import type { ResumeEntrypoint } from '../../commands.js'
import type { LogOption } from '../../types/logs.js'
import { checkCrossProjectResume } from '../../utils/crossProjectResume.js'
import { getWorktreePaths } from '../../utils/getWorktreePaths.js'
import { logError } from '../../utils/log.js'
import { agenticSessionSearch } from '../../utils/agenticSessionSearch.js'
import {
  buildCrossProjectResumeMessage,
  copyCrossProjectCommand,
  filterResumableSessions,
  loadResumeWorktreePaths,
} from '../../utils/resumeFlowModel.js'
import {
  getLastSessionLog,
  getSessionIdFromLog,
  isCustomTitleEnabled,
  isLiteLog,
  loadFullLog,
  loadSameRepoMessageLogs,
  searchSessionsByCustomTitle,
} from '../../utils/sessionStorage.js'
import { validateUuid } from '../../utils/uuid.js'

export { agenticSessionSearch, filterResumableSessions }

type ResumeResult =
  | { resultType: 'sessionNotFound'; arg: string }
  | { resultType: 'multipleMatches'; arg: string; count: number }

export function resumeHelpMessage(result: ResumeResult): string {
  switch (result.resultType) {
    case 'sessionNotFound':
      return `Session ${chalk.bold(result.arg)} was not found.`
    case 'multipleMatches':
      return `Found ${result.count} sessions matching ${chalk.bold(result.arg)}. Please use /resume to pick a specific session.`
  }
}

export async function handleResumeLogSelection({
  log,
  showAllProjects,
  worktreePaths,
  setResuming,
  onResume,
  onDone,
}: {
  log: LogOption
  showAllProjects: boolean
  worktreePaths: string[] | null
  setResuming: (resuming: boolean) => void
  onResume: (
    sessionId: UUID,
    log: LogOption,
    entrypoint: ResumeEntrypoint,
  ) => Promise<void>
  onDone: (
    result?: string,
    options?: { display?: 'user' | 'system' | 'skip' },
  ) => void
}): Promise<void> {
  const sessionId = validateUuid(getSessionIdFromLog(log))
  if (!sessionId) {
    onDone('Failed to resume conversation')
    return
  }

  const fullLog = isLiteLog(log) ? await loadFullLog(log) : log

  // The picker is only reachable after loading, which waits for worktree
  // paths to resolve.
  const crossProjectCheck = checkCrossProjectResume(
    fullLog,
    showAllProjects,
    worktreePaths ?? [],
  )
  if (crossProjectCheck.isCrossProject) {
    if (crossProjectCheck.isSameRepoWorktree) {
      setResuming(true)
      void onResume(sessionId, fullLog, 'slash_command_picker')
      return
    }

    await copyCrossProjectCommand(crossProjectCheck.command)

    const message = buildCrossProjectResumeMessage(crossProjectCheck.command)

    onDone(message, { display: 'user' })
    return
  }

  setResuming(true)
  void onResume(sessionId, fullLog, 'slash_command_picker')
}

export type ResumeArgResolution =
  | { kind: 'resumed' }
  | { kind: 'message'; message: string }

export async function resolveResumeArg(
  arg: string,
  onResume: (
    sessionId: UUID,
    log: LogOption,
    entrypoint: ResumeEntrypoint,
  ) => Promise<void> | void,
): Promise<ResumeArgResolution> {
  const worktreePaths = await getWorktreePaths(getOriginalCwd())
  const logs = await loadSameRepoMessageLogs(worktreePaths)
  if (logs.length === 0) {
    const message = 'No conversations found to resume.'
    return { kind: 'message', message }
  }

  const maybeSessionId = validateUuid(arg)
  if (maybeSessionId) {
    const matchingLogs = logs
      .filter(l => getSessionIdFromLog(l) === maybeSessionId)
      .sort((a, b) => b.modified.getTime() - a.modified.getTime())

    if (matchingLogs.length > 0) {
      const log = matchingLogs[0]!
      const fullLog = isLiteLog(log) ? await loadFullLog(log) : log
      void onResume(maybeSessionId, fullLog, 'slash_command_session_id')
      return { kind: 'resumed' }
    }

    // Enriched logs didn't find it — try direct file lookup. This handles
    // sessions filtered out by enrichLogs (e.g., first message >16KB makes
    // firstPrompt extraction fail, causing the session to be dropped).
    const directLog = await getLastSessionLog(maybeSessionId)
    if (directLog) {
      void onResume(maybeSessionId, directLog, 'slash_command_session_id')
      return { kind: 'resumed' }
    }
  }

  if (isCustomTitleEnabled()) {
    const titleMatches = await searchSessionsByCustomTitle(arg, {
      exact: true,
    })
    if (titleMatches.length === 1) {
      const log = titleMatches[0]!
      const sessionId = getSessionIdFromLog(log)
      if (sessionId) {
        const fullLog = isLiteLog(log) ? await loadFullLog(log) : log
        void onResume(sessionId, fullLog, 'slash_command_title')
        return { kind: 'resumed' }
      }
    }

    if (titleMatches.length > 1) {
      return {
        kind: 'message',
        message: resumeHelpMessage({
          resultType: 'multipleMatches',
          arg,
          count: titleMatches.length,
        }),
      }
    }
  }

  return {
    kind: 'message',
    message: resumeHelpMessage({ resultType: 'sessionNotFound', arg }),
  }
}
