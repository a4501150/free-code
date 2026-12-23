import React from 'react'
import { useTerminalSize } from 'src/hooks/useTerminalSize.js'
import type { Command } from '../commands.js'
import { LogSelector } from '../components/LogSelector.js'
import {
  ResumeSessionConflictDialog,
  type ResumeSessionConflictChoice,
} from '../components/ResumeSessionConflictDialog.js'
import { Spinner } from '../components/Spinner.js'
import { useResumeSessionLogs } from '../hooks/useResumeSessionLogs.js'
import { Box, Text } from '../ink.js'
import type {
  MCPServerConnection,
  ScopedMcpServerConfig,
} from '../services/mcp/types.js'
import {
  useAppState,
  useAppStateStore,
  useSetAppState,
} from '../state/AppState.js'
import type { Tool } from '../Tool.js'
import type { AgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'
import { checkCrossProjectResume } from '../utils/crossProjectResume.js'
import { consumeEarlyInput } from '../utils/earlyInput.js'
import { isCustomTitleEnabled } from '../utils/sessionStorage.js'
import type { ResumeSessionConflict } from '../utils/sessionRestore.js'
import type { LogOption } from '../types/logs.js'
import type { SessionSearchScope } from '../utils/agenticSessionSearch.js'
import type { Message } from '../types/message.js'
import type { ThinkingConfig } from '../utils/thinking.js'
import { REPL } from './REPL.js'
import { AttachedSession } from './AttachedSession.js'
import {
  agenticSessionSearch,
  copyCrossProjectCommand,
  exitResumeProcess,
  filterResumeConversationLogs,
  isConflictHolderAttachable,
  resumeConversationFromLog,
  type ResumedConversationUiData,
} from './resumeConversationModel.js'

type Props = {
  commands: Command[]
  worktreePaths: string[]
  initialTools: Tool[]
  mcpClients?: MCPServerConnection[]
  dynamicMcpConfig?: Record<string, ScopedMcpServerConfig>
  debug: boolean
  mainThreadAgentDefinition?: AgentDefinition
  autoConnectIdeFlag?: boolean
  strictMcpConfig?: boolean
  systemPrompt?: string
  appendSystemPrompt?: string
  initialSearchQuery?: string
  disableSlashCommands?: boolean
  forkSession?: boolean
  taskListId?: string
  filterByPr?: boolean | number | string
  thinkingConfig: ThinkingConfig
  onTurnComplete?: (messages: Message[]) => void | Promise<void>
}

export function ResumeConversation({
  commands,
  worktreePaths,
  initialTools,
  mcpClients,
  dynamicMcpConfig,
  debug,
  mainThreadAgentDefinition,
  autoConnectIdeFlag,
  strictMcpConfig = false,
  systemPrompt,
  appendSystemPrompt,
  initialSearchQuery,
  disableSlashCommands = false,
  forkSession,
  taskListId,
  filterByPr,
  thinkingConfig,
  onTurnComplete,
}: Props): React.ReactNode {
  const { rows } = useTerminalSize()
  const agentDefinitions = useAppState(s => s.agentDefinitions)
  const setAppState = useSetAppState()
  const appStateStore = useAppStateStore()
  const onAgenticSearch = React.useCallback(
    (
      query: string,
      logs: LogOption[],
      signal: AbortSignal | undefined,
      scope: SessionSearchScope,
    ) =>
      agenticSessionSearch(query, logs, signal, scope, {
        getAppState: () => appStateStore.getState(),
        setAppState: appStateStore.setState,
      }),
    [appStateStore],
  )
  // Keystrokes typed while the CLI was still starting up sit in the early
  // input buffer (stopped, not consumed, when App takes over stdin). The
  // picker is the first screen for --resume/--from-pr, so fold that text into
  // the search query; otherwise it is missing from the picker and later seeds
  // the resumed REPL prompt.
  const [initialQuery] = React.useState(() => {
    const earlyInput = consumeEarlyInput().replace(/\s+/g, ' ')
    return `${initialSearchQuery ?? ''}${earlyInput}`
  })
  const [resuming, setResuming] = React.useState(false)
  const {
    logs,
    loading,
    showAllProjects,
    loadMoreLogs,
    toggleAllProjects,
    reload,
  } = useResumeSessionLogs({ worktreePaths })
  const [resumeData, setResumeData] =
    React.useState<ResumedConversationUiData | null>(null)
  const [crossProjectCommand, setCrossProjectCommand] = React.useState<
    string | null
  >(null)
  const [ownershipConflict, setOwnershipConflict] = React.useState<{
    conflict: ResumeSessionConflict
    resolve: (choice: ResumeSessionConflictChoice) => void
  } | null>(null)
  const [joinPid, setJoinPid] = React.useState<number | null>(null)

  const filteredLogs = React.useMemo(
    () => filterResumeConversationLogs(logs, filterByPr),
    [logs, filterByPr],
  )
  const isResumeWithRenameEnabled = isCustomTitleEnabled()

  function onCancel() {
    exitResumeProcess(1)
  }

  async function onSelect(log: LogOption) {
    setResuming(true)
    const crossProjectCheck = checkCrossProjectResume(
      log,
      showAllProjects,
      worktreePaths,
    )
    if (crossProjectCheck.isCrossProject) {
      if (!crossProjectCheck.isSameRepoWorktree) {
        await copyCrossProjectCommand(crossProjectCheck.command)
        setCrossProjectCommand(crossProjectCheck.command)
        return
      }
    }

    const data = await resumeConversationFromLog({
      log,
      forkSession,
      mainThreadAgentDefinition,
      agentDefinitions,
      requestOwnershipChoice: async conflict => {
        const choice = await new Promise<ResumeSessionConflictChoice>(resolve =>
          setOwnershipConflict({ conflict, resolve }),
        )
        setOwnershipConflict(null)
        return choice
      },
      onJoin: setJoinPid,
      updateAppState: updater => setAppState(updater),
    })
    if (data) {
      setResumeData(data)
    }
  }

  if (joinPid !== null) {
    return <AttachedSession pid={joinPid} />
  }

  if (ownershipConflict) {
    return (
      <ResumeSessionConflictDialog
        sessionId={ownershipConflict.conflict.sessionId}
        holders={ownershipConflict.conflict.holders}
        holderAttachable={isConflictHolderAttachable(
          ownershipConflict.conflict.holders,
        )}
        onChoice={ownershipConflict.resolve}
      />
    )
  }

  if (crossProjectCommand) {
    return <CrossProjectMessage command={crossProjectCommand} />
  }

  if (resumeData) {
    return (
      <REPL
        debug={debug}
        commands={commands}
        initialTools={initialTools}
        initialMessages={resumeData.messages}
        initialFileHistorySnapshots={resumeData.fileHistorySnapshots}
        initialContentReplacements={resumeData.contentReplacements}
        initialAgentName={resumeData.agentName}
        initialAgentColor={resumeData.agentColor}
        mcpClients={mcpClients}
        dynamicMcpConfig={dynamicMcpConfig}
        strictMcpConfig={strictMcpConfig}
        systemPrompt={systemPrompt}
        appendSystemPrompt={appendSystemPrompt}
        mainThreadAgentDefinition={resumeData.mainThreadAgentDefinition}
        autoConnectIdeFlag={autoConnectIdeFlag}
        disableSlashCommands={disableSlashCommands}
        taskListId={taskListId}
        thinkingConfig={thinkingConfig}
        onTurnComplete={onTurnComplete}
      />
    )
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
      logs={filteredLogs}
      maxHeight={rows}
      onCancel={onCancel}
      onSelect={onSelect}
      onLogsChanged={isResumeWithRenameEnabled ? reload : undefined}
      onLoadMore={loadMoreLogs}
      initialSearchQuery={initialQuery}
      showAllProjects={showAllProjects}
      onToggleAllProjects={toggleAllProjects}
      onAgenticSearch={onAgenticSearch}
    />
  )
}

function CrossProjectMessage({
  command,
}: {
  command: string
}): React.ReactNode {
  React.useEffect(() => {
    const timeout = setTimeout(() => {
      exitResumeProcess(0)
    }, 100)
    return () => clearTimeout(timeout)
  }, [])

  return (
    <Box flexDirection="column" gap={1}>
      <Text>This conversation is from a different directory.</Text>
      <Box flexDirection="column">
        <Text>To resume, run:</Text>
        <Text> {command}</Text>
      </Box>
      <Text dimColor>(Command copied to clipboard)</Text>
    </Box>
  )
}
