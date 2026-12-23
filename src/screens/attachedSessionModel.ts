import { randomUUID } from 'crypto'
import { isBuddyTeaserWindow } from '../buddy/buddyModel.js'
import type { Command } from '../commands.js'
import { addToHistory, expandPastedTextRefs } from '../history.js'
import {
  connectAttachSurface,
  type AttachSurfaceClient,
} from './attached/attachSurface.js'
import type { AgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'
import { agentToolInterruptReason } from '../tools/AgentTool/agentPark.js'
import type { LocalAgentTaskState } from '../tasks/LocalAgentTask/LocalAgentTask.js'
import { isLocalAgentTask } from '../tasks/LocalAgentTask/LocalAgentTask.js'
import { exitAgentView } from '../state/agentViewHelpers.js'
import {
  IDLE_SPECULATION_STATE,
  type AppState,
} from '../state/AppStateStore.js'
import type { ToolPermissionContext, Tools } from '../Tool.js'
import type { Message } from '../types/message.js'
import type {
  WireEvent,
  WireImage,
  WireSessionMeta,
  WireTodo,
  WireTranscriptSnapshot,
} from '../session/wire.js'
import type { SessionView } from '../session/wireViewStore.js'
import { toWireItems } from '../session/toWire.js'
import type { PastedContent } from '../utils/config.js'
import { getGlobalConfig } from '../utils/config.js'
import { logForDebugging } from '../utils/debug.js'
import { getNextPermissionMode } from '../utils/permissions/getNextPermissionMode.js'
import { getInitialSettings } from '../utils/settings/settings.js'
import type { Task, TaskStatus } from '../utils/taskSchemas.js'
import { rpcBody } from '../webui/client/composerViews.js'

// The prompt wire's image media-type enum (WireImageSchema in session/wire.ts).
const WIRE_PROMPT_MEDIA_TYPES: readonly WireImage['mediaType'][] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]

export function shouldShowBuddyTeaserOnAttach(): boolean {
  return !getGlobalConfig().companion && isBuddyTeaserWindow()
}

export function getInitialShowInjectedContext(): boolean {
  return getInitialSettings().showInjectedContext !== false
}

export function connectSessionSurface({
  pid,
  sessionId,
  url,
  onEvent,
  onClose,
}: {
  pid: number
  sessionId?: string
  url?: string
  onEvent: (seq: number, event: WireEvent) => void
  onClose: (reason: string) => void
}): Promise<AttachSurfaceClient> {
  return connectAttachSurface(
    pid,
    {
      onEvent,
      onClose,
    },
    { sessionId, url },
  )
}

export function cancelAttachedTurn(client: AttachSurfaceClient | null): void {
  void client?.command('cancel', { kind: 'cancel' })
}

export function cycleAttachedPermissionMode(
  client: AttachSurfaceClient | null,
  ctx: ToolPermissionContext,
): void {
  logForDebugging(`[attached] cyclePermissionMode: currentMode=${ctx.mode}`)
  const nextMode = getNextPermissionMode(ctx)
  void client?.command('mode', {
    kind: 'mode_set',
    mode: nextMode,
  })
}

export function clearSpeculationForAcceptedPrompt(
  updateAppState: (updater: (prev: AppState) => AppState) => void,
): void {
  updateAppState(prev => ({
    ...prev,
    promptSuggestion: {
      text: null,
      promptId: null,
      shownAt: 0,
      acceptedAt: 0,
      generationRequestId: null,
    },
    speculation: IDLE_SPECULATION_STATE,
  }))
}

export function markPromptSuggestionShown(
  updateAppState: (updater: (prev: AppState) => AppState) => void,
): void {
  updateAppState(prev =>
    prev.promptSuggestion.shownAt !== 0 || !prev.promptSuggestion.text
      ? prev
      : {
          ...prev,
          promptSuggestion: {
            ...prev.promptSuggestion,
            shownAt: Date.now(),
          },
        },
  )
}

export function buildWirePromptImages(
  contents: Record<number, PastedContent>,
): WireImage[] | undefined {
  const images = Object.values(contents)
    .filter(
      c =>
        c.type === 'image' &&
        WIRE_PROMPT_MEDIA_TYPES.includes(c.mediaType as WireImage['mediaType']),
    )
    .map(c => ({
      mediaType: c.mediaType as WireImage['mediaType'],
      data: c.content,
    }))
  return images.length ? images : undefined
}

export type ComposerSubmitClassification =
  | { kind: 'tasks-dialog' }
  | { kind: 'rpc'; command: 'compact' | 'clear'; body: Record<string, unknown> }
  | { kind: 'prompt'; trimmed: string }

export function classifyComposerSubmit(
  input: string,
  isLocalHost: boolean,
): ComposerSubmitClassification {
  const trimmed = input.trim()
  const word = trimmed.split(/\s/)[0] ?? ''
  if (isLocalHost && trimmed === '/tasks') {
    return { kind: 'tasks-dialog' }
  }
  if (word === '/compact' || word === '/clear') {
    const command = word === '/compact' ? 'compact' : 'clear'
    return {
      kind: 'rpc',
      command,
      body: rpcBody(command) as Record<string, unknown>,
    }
  }
  return { kind: 'prompt', trimmed }
}

export function recordSubmittedPrompt({
  display,
  pastedContents,
  trimmed,
}: {
  display: string
  pastedContents: Record<number, PastedContent>
  trimmed: string
}): void {
  if (trimmed) {
    addToHistory({
      display,
      pastedContents,
    })
  }
}

export function buildInitialPromptSubmission(
  content: string,
  sessionEpoch: number,
): Record<string, unknown> {
  return {
    kind: 'prompt',
    content,
    delivery: 'next',
    commandId: randomUUID(),
    sessionEpoch,
  }
}

export function buildPromptSubmission({
  input,
  pastedContents,
  sessionEpoch,
  agentId,
}: {
  input: string
  pastedContents: Record<number, PastedContent>
  sessionEpoch: number
  agentId?: string
}) {
  const expanded = expandPastedTextRefs(input, pastedContents)
  const body: Record<string, unknown> = {
    kind: 'prompt',
    content: expanded,
    images: buildWirePromptImages(pastedContents),
    delivery: 'next',
    commandId: randomUUID(),
    sessionEpoch,
    ...(agentId !== undefined ? { agentId } : {}),
  }
  return { expanded, body }
}

export function resolveViewerPermissionContext({
  isLocalHost,
  storeContext,
  meta,
}: {
  isLocalHost: boolean
  storeContext: ToolPermissionContext
  meta: WireSessionMeta | null
}): ToolPermissionContext {
  return isLocalHost
    ? storeContext
    : meta
      ? ({ mode: meta.permissionMode } as ToolPermissionContext)
      : storeContext
}

export function writeViewerPermissionContext(
  updateAppState: (updater: (prev: AppState) => AppState) => void,
  ctx: ToolPermissionContext,
): void {
  updateAppState(prev => ({ ...prev, toolPermissionContext: ctx }))
}

export function buildViewerCommands(
  commandsProp: Command[] | undefined,
  catalogCommands: SessionView['catalog']['commands'],
): Command[] {
  return (
    commandsProp ??
    (catalogCommands.map(command => ({
      type: 'local',
      name: command.name,
      description: command.description ?? '',
      argumentHint: command.argHint,
      aliases: command.aliases,
    })) as unknown as Command[])
  )
}

export const EMPTY_AGENTS: AgentDefinition[] = []

export function buildTranscriptFacts(view: SessionView) {
  return {
    messageCount: view.order.length,
    maxPasteId: 0,
    hasAssistantMessage: view.order.some(
      id => view.items.get(id)?.kind === 'assistant',
    ),
  }
}

export function getViewedLocalAgentTask(
  tasks: AppState['tasks'],
  viewingAgentTaskId: string | undefined,
): LocalAgentTaskState | undefined {
  const viewedTask = viewingAgentTaskId ? tasks[viewingAgentTaskId] : undefined
  return viewedTask && isLocalAgentTask(viewedTask) ? viewedTask : undefined
}

export function handleViewedAgentEscape({
  viewingAgentTaskId,
  tasks,
  setAppState,
}: {
  viewingAgentTaskId: string
  tasks: AppState['tasks']
  setAppState: (updater: (prev: AppState) => AppState) => void
}): void {
  const task = tasks[viewingAgentTaskId]
  if (
    task &&
    task.type === 'local_agent' &&
    task.status === 'running' &&
    !task.parked
  ) {
    task.abortController?.abort(agentToolInterruptReason(task.agentId))
  } else {
    exitAgentView(setAppState)
  }
}

export function buildAgentTranscriptItems(
  viewedAgentTask: LocalAgentTaskState | undefined,
  agentSnapshot: WireTranscriptSnapshot | null,
) {
  const live = toWireItems(
    (viewedAgentTask?.messages ?? []) as readonly Message[],
  )
  if (!agentSnapshot) {
    return live.length > 0 ? live : null
  }
  const liveIds = new Set(live.map(item => item.id))
  const diskOnly = agentSnapshot.items.filter(item => !liveIds.has(item.id))
  return [...diskOnly, ...live]
}

export function buildViewedAgentView({
  view,
  viewingAgentTaskId,
  agentTranscriptItems,
  viewedAgentRunning,
}: {
  view: SessionView
  viewingAgentTaskId: string | undefined
  agentTranscriptItems: ReturnType<typeof buildAgentTranscriptItems>
  viewedAgentRunning: boolean
}): SessionView | null {
  if (!viewingAgentTaskId || !agentTranscriptItems) return null
  const items = new Map(agentTranscriptItems.map(item => [item.id, item]))
  return {
    ...view,
    items,
    order: agentTranscriptItems.map(item => item.id),
    streamDraft: null,
    meta: view.meta
      ? {
          ...view.meta,
          state: viewedAgentRunning ? 'running' : 'idle',
          inProgressToolUseIds: [],
        }
      : view.meta,
  }
}

export function buildBoardTasks(todos: readonly WireTodo[]): Task[] {
  return todos.map((todo, at) => ({
    id: String(at + 1),
    subject: todo.content,
    description: '',
    ...(todo.activeForm ? { activeForm: todo.activeForm } : {}),
    status: todo.status as TaskStatus,
    blocks: [],
    blockedBy: [],
  }))
}
