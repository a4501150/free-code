import { useCallback } from 'react'
import { randomUUID } from 'crypto'
import { getActiveAgentForInput } from '../../state/selectors.js'
import { getModel } from '../../utils/model/model.js'
import { fireCompanionObserver } from '../../buddy/observer.js'
import { count } from '../../utils/array.js'
import { logForDebugging } from '../../utils/debug.js'
import { logError } from '../../utils/log.js'
import { isHumanTurn } from '../../utils/messagePredicates.js'
import {
  getOriginalCwd,
  getSessionId,
  resetTurnHookDuration,
  resetTurnToolDuration,
} from '../../bootstrap/state.js'
import { query } from '../../query.js'
import { mergeUserContextRowAtAnchor } from '../../utils/contextInjection.js'
import { mergeClients } from '../useMergedClients.js'
import { getQuerySourceForREPL } from '../../utils/promptCategory.js'
import {
  queryCheckpoint,
  logQueryProfileReport,
} from '../../utils/queryProfiler.js'
import { getSystemPrompt } from '../../constants/prompts.js'
import { buildEffectiveSystemPrompt } from '../../utils/systemPrompt.js'
import { getSystemContext, getUserContext } from '../../context.js'
import { checkAndDisableBypassPermissionsIfNeeded } from '../../utils/permissions/bypassPermissionsKillswitch.js'
import { maybeMarkProjectOnboardingComplete } from '../../projectOnboardingState.js'
import { closeOpenDiffs, getConnectedIdeClient } from '../../utils/ide.js'
import { diagnosticTracker } from '../../services/diagnosticTracking.js'
import { generateSessionTitle } from '../../utils/sessionTitle.js'
import { saveAiGeneratedTitle } from '../../utils/sessionStorage.js'
import {
  handleMessageFromStream,
  isCompactBoundaryMessage,
  isSessionHandoverMessage,
  getMessagesAfterCompactBoundary,
  getContentText,
  createUserMessage,
  createAssistantMessage,
  createTurnDurationMessage,
} from '../../utils/messages.js'
import {
  removeTranscriptMessage,
  isLoggableMessage,
  isEphemeralToolProgress,
} from '../../utils/sessionStorage.js'
import {
  BASH_INPUT_TAG,
  COMMAND_MESSAGE_TAG,
  COMMAND_NAME_TAG,
  LOCAL_COMMAND_STDOUT_TAG,
} from '../../constants/xml.js'
import {
  enqueue,
  getCommandQueue,
  getCommandQueueLength,
} from '../../utils/messageQueueManager.js'
import {
  selectableUserMessagesFilter,
  messagesAfterAreOnlySynthetic,
} from '../../utils/messagePredicates.js'
import { removeLastFromHistory } from '../../history.js'
import { createAbortController } from '../../utils/abortController.js'
import type {
  Message as MessageType,
  UserMessage,
} from '../../types/message.js'
import type { EffortValue } from '../../utils/effort.js'
import type { AgentId } from '../../types/ids.js'
import type { ProcessUserInputContext } from '../../utils/processUserInput/processUserInput.js'
import type { AgentDefinition } from '../../tools/AgentTool/loadAgentsDir.js'
import type { MCPServerConnection } from '../../services/mcp/types.js'
import type { UUID } from 'crypto'
import type { QueryGuard } from '../../utils/QueryGuard.js'
import type { SpinnerMode } from '../../components/Spinner.js'
import type {
  StreamingToolUse,
  StreamingThinking,
  StreamApiMetricsUpdate,
} from '../../utils/messages.js'

export function useReplQueryExecution({
  messagesRef,
  setMessages,
  archiveMessages,
  onHandoverSeedApplied,
  setStreamMode,
  setStreamingToolUses,
  setStreamingThinking,
  setStreamingText,
  setResponseLength,
  onStreamingText,
  onApiMetrics,
  setSpinnerMessage,
  setSpinnerColor,
  setSpinnerShimmerColor,
  setCompactingStartTime,
  resetLoadingState,
  resetTimingRefs,
  queryGuard,
  setAbortController,
  scrollRef,
  setConversationId,
  setLastQueryCompletionTime,
  setAutoTitle,
  autoTitleAttemptedRef,
  setUserInputOnProcessing,
  inputValueRef,
  loadingStartTimeRef,
  totalPausedMsRef,
  restoreMessageSyncRef,
  getToolUseContext,
  mainThreadAgentDefinition,
  initialMcpClients,
  toolPermissionContext,
  setAppState,
  store,
  customSystemPrompt,
  appendSystemPrompt,
  canUseTool,
  onBeforeQuery,
  onTurnComplete,
  mrOnBeforeQuery,
  mrOnTurnComplete,
  titleDisabled,
  sessionTitle,
  agentTitle,
}: {
  messagesRef: React.RefObject<MessageType[]>
  setMessages: (action: React.SetStateAction<MessageType[]>) => void
  archiveMessages: (messages: MessageType[]) => void
  onHandoverSeedApplied: () => void
  setStreamMode: (mode: SpinnerMode) => void
  setStreamingToolUses: React.Dispatch<React.SetStateAction<StreamingToolUse[]>>
  setStreamingThinking: React.Dispatch<
    React.SetStateAction<StreamingThinking | null>
  >
  setStreamingText: (text: string | null) => void
  setResponseLength: (f: (prev: number) => number) => void
  onStreamingText: (f: (current: string | null) => string | null) => void
  onApiMetrics: (update: StreamApiMetricsUpdate) => void
  setSpinnerMessage: (msg: string | null) => void
  setSpinnerColor: (color: any) => void
  setSpinnerShimmerColor: (color: any) => void
  setCompactingStartTime: (
    time: number | null | ((prev: number | null) => number | null),
  ) => void
  resetLoadingState: () => void
  resetTimingRefs: () => void
  queryGuard: QueryGuard
  setAbortController: (controller: AbortController | null) => void
  scrollRef: React.RefObject<any>
  setConversationId: (id: any) => void
  setLastQueryCompletionTime: (time: number) => void
  setAutoTitle: (title: string | undefined) => void
  autoTitleAttemptedRef: React.MutableRefObject<boolean>
  setUserInputOnProcessing: (input: string | undefined) => void
  inputValueRef: React.RefObject<string>
  loadingStartTimeRef: React.RefObject<number>
  totalPausedMsRef: React.RefObject<number>
  restoreMessageSyncRef: React.MutableRefObject<(m: UserMessage) => void>
  getToolUseContext: (
    messages: MessageType[],
    newMessages: MessageType[],
    abortController: AbortController,
    mainLoopModel: string,
  ) => ProcessUserInputContext
  mainThreadAgentDefinition?: AgentDefinition
  initialMcpClients?: MCPServerConnection[]
  toolPermissionContext: any
  setAppState: (fn: (prev: any) => any) => void
  store: { getState: () => any; setState: (fn: (prev: any) => any) => void }
  customSystemPrompt?: string
  appendSystemPrompt?: string
  canUseTool: any
  onBeforeQuery?: (
    input: string,
    newMessages: MessageType[],
  ) => Promise<boolean>
  onTurnComplete?: (messages: MessageType[]) => void | Promise<void>
  mrOnBeforeQuery: (
    input: string,
    messages: MessageType[],
    newCount: number,
  ) => Promise<boolean>
  mrOnTurnComplete: (messages: MessageType[], aborted: boolean) => Promise<void>
  titleDisabled: boolean
  sessionTitle: string | undefined
  agentTitle: string | undefined
}) {
  const applyHandoverSeed = useCallback(
    (seed: MessageType[]) => {
      archiveMessages(messagesRef.current)
      setMessages(() => seed)
      setConversationId(randomUUID())
      onHandoverSeedApplied()
    },
    [
      archiveMessages,
      messagesRef,
      setMessages,
      setConversationId,
      onHandoverSeedApplied,
    ],
  )

  const onQueryEvent = useCallback(
    (event: Parameters<typeof handleMessageFromStream>[0]) => {
      handleMessageFromStream(
        event,
        newMessage => {
          if (isSessionHandoverMessage(newMessage)) {
            applyHandoverSeed(newMessage.seed)
            return
          }
          if (isCompactBoundaryMessage(newMessage)) {
            setMessages(old => [
              ...getMessagesAfterCompactBoundary(old),
              newMessage,
            ])
            setConversationId(randomUUID())
            scrollRef.current?.scrollToBottom()
          } else if (
            newMessage.type === 'progress' &&
            isEphemeralToolProgress(newMessage.data.type)
          ) {
            setMessages(oldMessages => {
              const last = oldMessages.at(-1)
              if (
                last?.type === 'progress' &&
                last.parentToolUseID === newMessage.parentToolUseID &&
                last.data.type === newMessage.data.type
              ) {
                const copy = oldMessages.slice()
                copy[copy.length - 1] = newMessage
                return copy
              }
              return [...oldMessages, newMessage]
            })
          } else if (
            newMessage.type === 'attachment' &&
            newMessage.attachment.type === 'user_context_snapshot'
          ) {
            // Session-context facts belong above the first user message —
            // that is where the request-side insert materializes them, and the
            // transcript order must mirror the wire order.
            setMessages(oldMessages =>
              mergeUserContextRowAtAnchor(oldMessages, newMessage),
            )
          } else {
            setMessages(oldMessages => [...oldMessages, newMessage])
          }
        },
        newContent => {
          setResponseLength(length => length + newContent.length)
        },
        setStreamMode,
        setStreamingToolUses,
        tombstonedMessage => {
          // Match by UUID: query.ts may yield a cloned assistant message
          // (tool_use input backfill) while the tombstone carries the
          // original, so reference equality misses the state entry. A
          // surviving state copy would keep chaining the next recorded
          // record's parentUuid to a message the removal deleted from disk.
          setMessages(oldMessages =>
            oldMessages.filter(m => m.uuid !== tombstonedMessage.uuid),
          )
          void removeTranscriptMessage(tombstonedMessage.uuid)
        },
        setStreamingThinking,
        onApiMetrics,
        onStreamingText,
      )
    },
    [
      setMessages,
      setResponseLength,
      onApiMetrics,
      setStreamMode,
      setStreamingToolUses,
      setStreamingThinking,
      onStreamingText,
      scrollRef,
      setConversationId,
      applyHandoverSeed,
    ],
  )

  const onQueryImpl = useCallback(
    async (
      messagesIncludingNewMessages: MessageType[],
      newMessages: MessageType[],
      abortController: AbortController,
      shouldQuery: boolean,
      additionalAllowedTools: string[],
      mainLoopModelParam: string,
      effort?: EffortValue,
    ) => {
      if (shouldQuery) {
        const freshClients = mergeClients(
          initialMcpClients,
          store.getState().mcp.clients,
        )
        void diagnosticTracker.handleQueryStart(freshClients)
        const ideClient = getConnectedIdeClient(freshClients)
        if (ideClient) {
          void closeOpenDiffs(ideClient)
        }
      }

      void maybeMarkProjectOnboardingComplete()

      if (
        !titleDisabled &&
        !sessionTitle &&
        !agentTitle &&
        !autoTitleAttemptedRef.current
      ) {
        const firstUserMessage = newMessages.find(
          m => m.type === 'user' && !m.isMeta,
        )
        const text =
          firstUserMessage?.type === 'user'
            ? getContentText(firstUserMessage.message.content)
            : null
        if (
          text &&
          !text.startsWith(`<${LOCAL_COMMAND_STDOUT_TAG}>`) &&
          !text.startsWith(`<${COMMAND_MESSAGE_TAG}>`) &&
          !text.startsWith(`<${COMMAND_NAME_TAG}>`) &&
          !text.startsWith(`<${BASH_INPUT_TAG}>`)
        ) {
          autoTitleAttemptedRef.current = true
          void generateSessionTitle(text, new AbortController().signal).then(
            title => {
              if (title) {
                setAutoTitle(title)
                saveAiGeneratedTitle(getSessionId() as UUID, title)
              } else autoTitleAttemptedRef.current = false
            },
            () => {
              autoTitleAttemptedRef.current = false
            },
          )
        }
      }

      store.setState(prev => {
        const cur = prev.toolPermissionContext.alwaysAllowRules.command
        if (
          cur === additionalAllowedTools ||
          (cur?.length === additionalAllowedTools.length &&
            cur.every(
              (v: string, i: number) => v === additionalAllowedTools[i],
            ))
        ) {
          return prev
        }
        return {
          ...prev,
          toolPermissionContext: {
            ...prev.toolPermissionContext,
            alwaysAllowRules: {
              ...prev.toolPermissionContext.alwaysAllowRules,
              command: additionalAllowedTools,
            },
          },
        }
      })

      if (!shouldQuery) {
        if (newMessages.some(isCompactBoundaryMessage)) {
          setConversationId(randomUUID())
        }
        resetLoadingState()
        setAbortController(null)
        return
      }

      const toolUseContext = getToolUseContext(
        messagesIncludingNewMessages,
        newMessages,
        abortController,
        mainLoopModelParam,
      )
      const { tools: freshTools } = toolUseContext.options

      if (effort !== undefined) {
        toolUseContext.effortOverride = effort
      }

      queryCheckpoint('query_context_loading_start')
      const [, defaultSystemPrompt, baseUserContext, systemContext] =
        await Promise.all([
          checkAndDisableBypassPermissionsIfNeeded(
            toolPermissionContext,
            setAppState,
          ),
          getSystemPrompt(
            freshTools,
            Array.from(
              toolPermissionContext.additionalWorkingDirectories.keys(),
            ),
          ),
          getUserContext(),
          getSystemContext(),
        ])
      const userContext = baseUserContext
      queryCheckpoint('query_context_loading_end')

      const systemPrompt = buildEffectiveSystemPrompt({
        mainThreadAgentDefinition,
        toolUseContext,
        customSystemPrompt,
        defaultSystemPrompt,
        appendSystemPrompt,
      })
      toolUseContext.renderedSystemPrompt = systemPrompt

      queryCheckpoint('query_query_start')
      resetTurnHookDuration()
      resetTurnToolDuration()

      for await (const event of query({
        messages: messagesIncludingNewMessages,
        systemPrompt,
        userContext,
        systemContext,
        canUseTool,
        toolUseContext,
        querySource: getQuerySourceForREPL(),
      })) {
        onQueryEvent(event)
      }

      queryCheckpoint('query_end')
      resetLoadingState()
      logQueryProfileReport()
      await onTurnComplete?.(messagesRef.current)
      // Companion keyword reactions on the finished turn (self-debounced,
      // no-ops unhatched/muted).
      void fireCompanionObserver(messagesRef.current, reaction =>
        setAppState(prev => ({ ...prev, companionReaction: reaction })),
      )
    },
    [
      initialMcpClients,
      resetLoadingState,
      getToolUseContext,
      toolPermissionContext,
      setAppState,
      customSystemPrompt,
      onTurnComplete,
      appendSystemPrompt,
      canUseTool,
      mainThreadAgentDefinition,
      onQueryEvent,
      sessionTitle,
      titleDisabled,
      agentTitle,
      autoTitleAttemptedRef,
      setAutoTitle,
      store,
      setAbortController,
      setConversationId,
      messagesRef,
    ],
  )

  const onQuery = useCallback(
    async (
      newMessages: MessageType[],
      abortController: AbortController,
      shouldQuery: boolean,
      additionalAllowedTools: string[],
      mainLoopModelParam: string,
      onBeforeQueryCallback?: (
        input: string,
        newMessages: MessageType[],
      ) => Promise<boolean>,
      input?: string,
      effort?: EffortValue,
    ): Promise<void> => {
      const thisGeneration = queryGuard.tryStart()
      if (thisGeneration === null) {
        // Stamp the queue entry with the transcript view the input targeted:
        // an agentId-carrying prompt drains into THAT agent's conversation
        // (query.ts's gate + the park wake), never into the main thread.
        const target = getActiveAgentForInput(store.getState())
        const agentId =
          target.type === 'named_agent'
            ? (target.task.id as AgentId)
            : undefined
        newMessages
          .filter((m): m is UserMessage => m.type === 'user' && !m.isMeta)
          .map(_ => getContentText(_.message.content))
          .filter(_ => _ !== null)
          .forEach((msg, i) => {
            enqueue({ value: msg, mode: 'prompt', agentId })
          })
        return
      }

      try {
        resetTimingRefs()
        const handoverEvent = newMessages.find(isSessionHandoverMessage)
        if (handoverEvent) {
          applyHandoverSeed(handoverEvent.seed)
        } else {
          setMessages(oldMessages => [...oldMessages, ...newMessages])
        }
        setResponseLength(_ => 0)
        setStreamingToolUses([])
        setStreamingText(null)

        const latestMessages = messagesRef.current

        if (input) {
          await mrOnBeforeQuery(input, latestMessages, newMessages.length)
        }

        if (onBeforeQueryCallback && input) {
          const shouldProceed = await onBeforeQueryCallback(
            input,
            latestMessages,
          )
          if (!shouldProceed) {
            return
          }
        }

        await onQueryImpl(
          latestMessages,
          newMessages,
          abortController,
          shouldQuery,
          additionalAllowedTools,
          mainLoopModelParam,
          effort,
        ).catch(e => {
          logError(e)
          throw e
        })
      } finally {
        if (queryGuard.end(thisGeneration)) {
          setLastQueryCompletionTime(Date.now())
          resetLoadingState()

          await mrOnTurnComplete(
            messagesRef.current,
            abortController.signal.aborted,
          )

          const turnDurationMs =
            Date.now() - loadingStartTimeRef.current - totalPausedMsRef.current
          if (turnDurationMs > 30000 && !abortController.signal.aborted) {
            setMessages(prev => [
              ...prev,
              createTurnDurationMessage(
                turnDurationMs,
                count(prev, isLoggableMessage),
              ),
            ])
          }

          setAbortController(null)
        }

        if (
          abortController.signal.reason === 'user-cancel' &&
          !queryGuard.isActive &&
          inputValueRef.current === '' &&
          getCommandQueueLength() === 0 &&
          !store.getState().viewingAgentTaskId
        ) {
          const msgs = messagesRef.current
          const lastUserMsg = msgs.findLast(selectableUserMessagesFilter)
          if (lastUserMsg) {
            const idx = msgs.lastIndexOf(lastUserMsg)
            if (messagesAfterAreOnlySynthetic(msgs, idx)) {
              removeLastFromHistory()
              restoreMessageSyncRef.current(lastUserMsg)
            }
          }
        }
      }
    },
    [
      onQueryImpl,
      setAppState,
      resetLoadingState,
      queryGuard,
      mrOnBeforeQuery,
      mrOnTurnComplete,
      resetTimingRefs,
      setMessages,
      setResponseLength,
      setStreamingToolUses,
      setStreamingText,
      messagesRef,
      setAbortController,
      setConversationId,
      applyHandoverSeed,
      setLastQueryCompletionTime,
      inputValueRef,
      loadingStartTimeRef,
      totalPausedMsRef,
      restoreMessageSyncRef,
      store,
    ],
  )

  const handleIncomingPrompt = useCallback(
    (content: string, options?: { isMeta?: boolean }): boolean => {
      if (queryGuard.isActive) return false

      if (
        getCommandQueue().some(
          cmd => cmd.mode === 'prompt' || cmd.mode === 'bash',
        )
      ) {
        return false
      }

      const newAbortController = createAbortController()
      setAbortController(newAbortController)

      const userMessage = createUserMessage({
        content,
        isMeta: options?.isMeta ? true : undefined,
      })

      const currentState = store.getState()
      void onQuery(
        [userMessage],
        newAbortController,
        true,
        [],
        currentState.mainLoopModelForSession ??
          currentState.mainLoopModel ??
          getModel('model'),
      )
      return true
    },
    [onQuery, store, queryGuard, setAbortController],
  )

  return {
    onQueryEvent,
    onQueryImpl,
    onQuery,
    handleIncomingPrompt,
  }
}
