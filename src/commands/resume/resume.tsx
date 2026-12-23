import figures from 'figures'
import * as React from 'react'
import type { UUID } from 'crypto'
import type { CommandResultDisplay, ResumeEntrypoint } from '../../commands.js'
import { LogSelector } from '../../components/LogSelector.js'
import { MessageResponse } from '../../components/MessageResponse.js'
import { Spinner } from '../../components/Spinner.js'
import { useIsInsideModal } from '../../context/modalContext.js'
import { useResumeSessionLogs } from '../../hooks/useResumeSessionLogs.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import { Box, Text } from '../../ink.js'
import type { LocalJSXCommandCall } from '../../types/command.js'
import type { LogOption } from '../../types/logs.js'
import { logError } from '../../utils/log.js'
import { loadResumeWorktreePaths } from '../../utils/resumeFlowModel.js'
import type { SessionSearchScope } from '../../utils/agenticSessionSearch.js'
import { getSessionId } from '../../bootstrap/state.js'
import {
  agenticSessionSearch,
  filterResumableSessions,
  handleResumeLogSelection,
  resolveResumeArg,
} from './resumeCommandModel.js'

function ResumeError({
  message,
  args,
  onDone,
}: {
  message: string
  args: string
  onDone: () => void
}): React.ReactNode {
  React.useEffect(() => {
    const timer = setTimeout(onDone, 0)
    return () => clearTimeout(timer)
  }, [onDone])

  return (
    <Box flexDirection="column">
      <Text dimColor>
        {figures.pointer} /resume {args}
      </Text>
      <MessageResponse>
        <Text>{message}</Text>
      </MessageResponse>
    </Box>
  )
}

function ResumeCommand({
  onDone,
  onResume,
  onAgenticSearch,
}: {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  onResume: (
    sessionId: UUID,
    log: LogOption,
    entrypoint: ResumeEntrypoint,
  ) => Promise<void>
  onAgenticSearch: (
    query: string,
    logs: LogOption[],
    signal: AbortSignal | undefined,
    scope: SessionSearchScope,
  ) => Promise<LogOption[]>
}): React.ReactNode {
  const [worktreePaths, setWorktreePaths] = React.useState<string[] | null>(
    null,
  )
  const [resuming, setResuming] = React.useState(false)
  const { rows } = useTerminalSize()
  const insideModal = useIsInsideModal()
  const {
    logs,
    loading,
    showAllProjects,
    loadMoreLogs,
    toggleAllProjects,
    reload,
  } = useResumeSessionLogs({
    worktreePaths,
    onError: () => onDone('Failed to load conversations'),
  })

  // Same as the --resume startup screen, minus the current session.
  const resumableLogs = React.useMemo(
    () => filterResumableSessions(logs, getSessionId()),
    [logs],
  )

  React.useEffect(() => {
    void loadResumeWorktreePaths().then(setWorktreePaths)
  }, [])

  async function handleSelect(log: LogOption) {
    await handleResumeLogSelection({
      log,
      showAllProjects,
      worktreePaths,
      setResuming,
      onResume,
      onDone,
    })
  }

  function handleCancel() {
    onDone('Resume cancelled', { display: 'system' })
  }

  if (loading) {
    return (
      <Box>
        <Spinner />
        <Text> Loading conversations…</Text>
      </Box>
    )
  }

  if (resuming) {
    return (
      <Box>
        <Spinner />
        <Text> Resuming conversation…</Text>
      </Box>
    )
  }

  return (
    <LogSelector
      logs={resumableLogs}
      maxHeight={insideModal ? Math.floor(rows / 2) : rows - 2}
      onCancel={handleCancel}
      onSelect={handleSelect}
      onLogsChanged={reload}
      onLoadMore={loadMoreLogs}
      showAllProjects={showAllProjects}
      onToggleAllProjects={toggleAllProjects}
      onAgenticSearch={onAgenticSearch}
    />
  )
}

export const call: LocalJSXCommandCall = async (onDone, context, args) => {
  const onResume = async (
    sessionId: UUID,
    log: LogOption,
    entrypoint: ResumeEntrypoint,
  ) => {
    try {
      await context.resume?.(sessionId, log, entrypoint)
      onDone(undefined, { display: 'skip' })
    } catch (error) {
      logError(error as Error)
      onDone(`Failed to resume: ${(error as Error).message}`)
    }
  }

  const arg = args?.trim()

  if (!arg) {
    const searchRunContext = {
      getAppState: context.getAppState,
      setAppState: context.setAppState,
    }
    const onAgenticSearch = (
      query: string,
      logs: LogOption[],
      signal: AbortSignal | undefined,
      scope: SessionSearchScope,
    ) => agenticSessionSearch(query, logs, signal, scope, searchRunContext)
    return (
      <ResumeCommand
        key={Date.now()}
        onDone={onDone}
        onResume={onResume}
        onAgenticSearch={onAgenticSearch}
      />
    )
  }

  const outcome = await resolveResumeArg(arg, onResume)
  if (outcome.kind === 'resumed') {
    return null
  }

  const message = outcome.message
  return (
    <ResumeError message={message} args={arg} onDone={() => onDone(message)} />
  )
}

export { filterResumableSessions }
