/**
 * The attach-protocol ⇄ wire-protocol adapter.
 *
 * The viewer (`AttachedSession.tsx` + `src/screens/attached/*`) is written
 * against the branch's wire protocol (`src/session/wire.ts`), while main's
 * joined sessions publish through the gateway attach protocol
 * (`src/server/attachHost.ts` over `webui/gateway/attachClient.ts`). This
 * module translates in both directions so the viewer files stay identical
 * to their branch originals:
 *
 * - events: `AttachEventBody` → `WireEvent` before `store.apply`. The
 *   transcript layer is near-identity (`WebTranscriptItem` is a field subset
 *   of `WireItem`, same patch shapes); permissions become bare permission
 *   requests (main's protocol carries no question/hook/elicitation asks —
 *   those stay with the owning session); `pending_commands` renames to
 *   `queue`; `catalog` rides the snapshot when the host built one, with a
 *   synthesis from the legacy `models`/`commands` fields as fallback.
 * - commands: the viewer's verbs → `AttachRequestBody`. `rpc` survives only
 *   for `/compact` and `/clear`, which ride the session's own command
 *   processing as plain submits; subagent steering (`prompt` with `agentId`)
 *   has no attach equivalent and is rejected with a clear error.
 *
 * The socket still closes for good on drop (no SSE-style resume): the
 * reducer's `resync_required` handling expects the re-`subscribe` this
 * wrapper issues, exactly like the minimal viewer did.
 */
import { randomUUID } from 'crypto'
import {
  connectAttachClient,
  type AttachClient,
} from '../../webui/gateway/attachClient.js'
import type {
  AttachEventBody,
  AttachRequestBody,
  AttachResponse,
  WebImagePayload,
  WebModelOption,
  WebPermissionRequest,
  WebSessionMeta,
  WebSlashCommand,
  WebSubmitImage,
  WebTaskOutput,
  WebTaskSummary,
  WebTaskTranscript,
} from '../../webui/protocol/attachSchemas.js'
import type { TranscriptPatch } from '../../webui/protocol/transcriptWire.js'
import type {
  WireCatalog,
  WireEvent,
  WireImagePayload,
  WireItem,
  WirePermissionDecision,
  WireRequest,
  WireSessionMeta,
  WireTask,
  WireTaskOutput,
  WireTranscriptPatch,
  WireTranscriptSnapshot,
} from '../../session/wire.js'

export type SurfaceResponse = {
  ok: boolean
  result?: unknown
  error?: { code: string; message: string }
}

/** The command paths the viewer issues; dispatch reads `body.kind`. */
export type SurfaceCommandPath =
  | 'prompt'
  | 'cancel'
  | 'mode'
  | 'rpc'
  | 'request_respond'

export type AttachSurfaceClient = {
  readonly pid: number
  readonly processNonce: string
  command(
    path: SurfaceCommandPath,
    body?: Record<string, unknown>,
  ): Promise<SurfaceResponse>
  image(itemId: string): Promise<WireImagePayload | null>
  agentTranscript(agentId: string): Promise<WireTranscriptSnapshot | null>
  taskOutput(
    taskId: string,
    tailBytes?: number,
    from?: number,
  ): Promise<WireTaskOutput | null>
  close(): void
}

export type AttachSurfaceEvents = {
  onEvent(seq: number, event: WireEvent): void
  onClose(reason: string): void
}

// ---------------------------------------------------------------------------
// Event direction: attach → wire

/** Near-identity: every `WebTranscriptItem` field is a valid `WireItem` field. */
function toWireItem(item: WireItem): WireItem {
  return item
}

function toWireMeta(meta: WebSessionMeta): WireSessionMeta {
  return {
    sessionId: meta.sessionId,
    sessionEpoch: meta.sessionEpoch,
    cwd: meta.cwd,
    startedAt: meta.startedAt,
    // Absent means the account default, matching the wire's null semantics.
    model: meta.model ?? null,
    permissionMode: meta.permissionMode as WireSessionMeta['permissionMode'],
    state: meta.state,
    activity: meta.activity,
    context: meta.context,
    costUsd: meta.costUsd,
    linesAdded: meta.linesAdded,
    linesRemoved: meta.linesRemoved,
    inProgressToolUseIds: meta.inProgressToolUseIds,
  }
}

/** Bare permission: the trays render the tool's own dialog from `input`. */
function toWireRequest(request: WebPermissionRequest): WireRequest {
  return {
    requestId: request.requestId,
    kind: 'permission',
    openedAt: request.openedAt,
    toolName: request.toolName,
    toolUseId: request.toolUseId,
    description: request.description,
    input: request.input,
    ...(request.title !== undefined ? { title: request.title } : {}),
    ...(request.blockedPath !== undefined
      ? { blockedPath: request.blockedPath }
      : {}),
    ...(request.agentId !== undefined ? { agentId: request.agentId } : {}),
  }
}

function toWireTask(task: WebTaskSummary): WireTask {
  return {
    id: task.id,
    kind: task.taskType,
    description: task.description,
    status: task.status,
    startTime: task.startTime,
    ...(task.endTime !== undefined ? { endTime: task.endTime } : {}),
    ...(task.name !== undefined ? { name: task.name } : {}),
    ...(task.agentType !== undefined ? { agentType: task.agentType } : {}),
    ...(task.model !== undefined ? { model: task.model } : {}),
    ...(task.command !== undefined ? { command: task.command } : {}),
    ...(task.interactive !== undefined
      ? { interactive: task.interactive }
      : {}),
    ...(task.toolUseId !== undefined ? { toolUseId: task.toolUseId } : {}),
    ...(task.exitCode !== undefined ? { exitCode: task.exitCode } : {}),
    ...(task.toolUseCount !== undefined
      ? { toolUseCount: task.toolUseCount }
      : {}),
    ...(task.tokenCount !== undefined ? { tokenCount: task.tokenCount } : {}),
    ...(task.pendingCount !== undefined
      ? { pendingCount: task.pendingCount }
      : {}),
  }
}

function synthesizeCatalog(
  models: WebModelOption[],
  commands: WebSlashCommand[],
): WireCatalog {
  return {
    models: models.map(model => ({ value: model.value, label: model.label })),
    commands: commands.map(command => ({
      name: command.name,
      ...(command.description !== undefined
        ? { description: command.description }
        : {}),
    })),
    permissionModes: [],
  }
}

function toWirePatch(patch: TranscriptPatch): WireTranscriptPatch {
  if (patch.type === 'replace') {
    return {
      type: 'replace',
      snapshot: {
        items: patch.snapshot.items.map(toWireItem),
        order: patch.snapshot.order,
      },
    }
  }
  return {
    type: 'delta',
    upsert: patch.upsert.map(toWireItem),
    remove: patch.remove,
    ...(patch.orderAppend !== undefined
      ? { orderAppend: patch.orderAppend }
      : {}),
    ...(patch.order !== undefined ? { order: patch.order } : {}),
  }
}

export function attachEventToWireEvent(
  event: AttachEventBody,
): WireEvent | null {
  switch (event.kind) {
    case 'snapshot':
      return {
        kind: 'snapshot',
        meta: toWireMeta(event.meta),
        transcript: {
          items: event.transcript.items.map(toWireItem),
          order: event.transcript.order,
        },
        requests: event.permissions.map(toWireRequest),
        todos: event.todos,
        pendingCommands: event.pendingCommands,
        tasks: (event.tasks ?? []).map(toWireTask),
        catalog:
          event.catalog ?? synthesizeCatalog(event.models, event.commands),
      }
    case 'transcript':
      return { kind: 'transcript', patch: toWirePatch(event.patch) }
    case 'meta':
      return { kind: 'meta', meta: toWireMeta(event.meta) }
    case 'stream':
      return { kind: 'stream', draft: event.draft }
    case 'permission_opened':
      return { kind: 'request_opened', request: toWireRequest(event.request) }
    case 'permission_closed':
      // `attachHost` closes with 'allow' | 'deny' | 'resolved_elsewhere';
      // every one of those retires the tray, which is all the wire outcome
      // carries.
      return {
        kind: 'request_closed',
        requestId: event.requestId,
        outcome: 'resolved',
      }
    case 'todos':
      return { kind: 'todos', todos: event.todos }
    case 'pending_commands':
      return { kind: 'queue', commands: event.commands }
    case 'tasks':
      return { kind: 'tasks', tasks: event.tasks.map(toWireTask) }
    case 'session_changed':
      return {
        kind: 'session_changed',
        sessionId: event.sessionId,
        sessionEpoch: event.sessionEpoch,
      }
    case 'resync_required':
      return { kind: 'resync_required' }
    // Per-task push streams (`subscribe_task`): the viewer polls
    // `agentTranscript` instead, so these frames have no consumer.
    case 'task_transcript':
    case 'task_output':
      return null
  }
}

// ---------------------------------------------------------------------------
// Command direction: viewer verb → attach request

/**
 * The wire's prompt body, narrowed to what the attach protocol can carry.
 * `agentId` (subagent steering) has no attach equivalent — main's `submit`
 * always lands on the main session — so it is rejected rather than misrouted.
 */
function promptToSubmit(
  body: Record<string, unknown>,
): AttachRequestBody | SurfaceResponse {
  if (body.agentId !== undefined) {
    return {
      ok: false,
      error: {
        code: 'unsupported',
        message:
          'Steering a background agent is not supported from a joined session',
      },
    }
  }
  return {
    kind: 'submit',
    commandId:
      typeof body.commandId === 'string' ? body.commandId : randomUUID(),
    content: typeof body.content === 'string' ? body.content : '',
    images: Array.isArray(body.images)
      ? (body.images as WebSubmitImage[])
      : undefined,
    delivery: body.delivery === 'interrupt' ? 'interrupt' : 'next',
    sessionEpoch: typeof body.sessionEpoch === 'number' ? body.sessionEpoch : 0,
  }
}

/**
 * Viewer verb → attach request, or a ready-made failure response when the
 * verb has no attach equivalent. Exported for the adapter's unit test.
 */
export function commandToAttach(
  body: Record<string, unknown>,
  sessionEpoch: number,
): AttachRequestBody | SurfaceResponse {
  switch (body.kind) {
    case 'prompt':
      return promptToSubmit(body)
    case 'cancel':
      return { kind: 'interrupt' }
    case 'mode_set':
      return {
        kind: 'set_permission_mode',
        mode: body.mode as 'default' | 'acceptEdits' | 'plan',
      }
    case 'model_set':
      return { kind: 'set_model', model: String(body.model ?? '') }
    case 'request_respond': {
      const response = body.response as
        | { kind: 'permission'; decision: WirePermissionDecision }
        | { kind: 'hook_prompt' | 'elicitation' }
        | undefined
      if (response?.kind !== 'permission') {
        return {
          ok: false,
          error: {
            code: 'unsupported',
            message:
              'Only permission requests are answerable from a joined session',
          },
        }
      }
      // The wire decision's extra arms (setMode/feedback/updates) are
      // structurally assignable; zod strips them, so a plan approval from
      // the joiner degrades to a plain allow.
      return {
        kind: 'permission_decision',
        requestId: String(body.requestId ?? ''),
        decision: response.decision,
      }
    }
    case 'rpc': {
      // /compact and /clear render nothing when the host runs them, so the
      // viewer sends them as rpc on the wire; here they ride the session's
      // own slash-command processing as plain submits.
      if (body.method === 'compact' || body.method === 'clear') {
        return {
          kind: 'submit',
          commandId: randomUUID(),
          content: `/${String(body.method)}`,
          delivery: 'next',
          sessionEpoch,
        }
      }
      return {
        ok: false,
        error: {
          code: 'unsupported',
          message: `This join has no rpc channel for ${String(body.method)}`,
        },
      }
    }
    default:
      return {
        ok: false,
        error: {
          code: 'unsupported',
          message: `No attach equivalent for ${String(body.kind)}`,
        },
      }
  }
}

// ---------------------------------------------------------------------------
// Connection

/**
 * Connects to one session process's attach socket and presents it as the
 * wire surface the viewer expects. The handshake + `subscribe` complete
 * before this resolves, so — like the branch surface — the first event the
 * handler sees is the snapshot.
 *
 * `options.sessionId`/`options.url` exist for signature parity with the
 * branch surface; main's attach socket serves the descriptor's primary
 * session only, so they are currently ignored.
 */
export async function connectAttachSurface(
  pid: number,
  handlers: AttachSurfaceEvents,
  options?: { sessionId?: string; url?: string },
): Promise<AttachSurfaceClient> {
  let client: AttachClient | null = null

  const raw = await connectAttachClient(pid, {
    onEvent(seq, event) {
      const wire = attachEventToWireEvent(event)
      if (wire === null) return
      handlers.onEvent(seq, wire)
      // The reducer strands the view on `resync_required`; the fresh
      // snapshot only arrives if this side re-subscribes.
      if (event.kind === 'resync_required') {
        void client?.request({ kind: 'subscribe' })
      }
    },
    onClose(reason) {
      handlers.onClose(reason)
    },
  })
  client = raw

  await raw.request({ kind: 'subscribe' })

  return {
    pid: raw.pid,
    processNonce: raw.processNonce,
    async command(path, body) {
      const request = commandToAttach(body ?? {}, raw.meta.sessionEpoch ?? 0)
      if (!('kind' in request)) return request
      try {
        const response: AttachResponse = await raw.request(request)
        return {
          ok: response.ok,
          ...(response.result !== undefined ? { result: response.result } : {}),
          ...(response.error !== undefined ? { error: response.error } : {}),
        }
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'request_failed',
            message: err instanceof Error ? err.message : String(err),
          },
        }
      }
    },
    async image(itemId) {
      const response = await raw.request({ kind: 'get_image', itemId })
      if (!response.ok || response.result === undefined) return null
      const payload = response.result as WebImagePayload
      return { mediaType: payload.mediaType, data: payload.data }
    },
    async agentTranscript(agentId) {
      const response = await raw.request({
        kind: 'get_task_transcript',
        taskId: agentId,
      })
      if (!response.ok || response.result === undefined) return null
      const transcript = response.result as WebTaskTranscript
      return {
        items: transcript.items.map(toWireItem),
        order: transcript.items.map(item => item.id),
      }
    },
    async taskOutput(taskId, tailBytes) {
      // `from` (delta reads) has no attach equivalent; the viewer never
      // passes it. The tail read is the same shape on both protocols.
      const response = await raw.request({
        kind: 'get_task_output',
        taskId,
        ...(tailBytes !== undefined ? { tailBytes } : {}),
      })
      if (!response.ok || response.result === undefined) return null
      const output = response.result as WebTaskOutput
      return {
        content: output.content,
        offset: output.offset,
        bytesTotal: output.bytesTotal,
        done: output.done,
      }
    },
    close() {
      raw.close()
    },
  }
}
