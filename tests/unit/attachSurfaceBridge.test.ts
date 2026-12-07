/**
 * The attach ⇄ wire adapter: the two pure decisions the joined-session
 * viewer's transport makes (event mapping, verb mapping).
 */
import { describe, expect, test } from 'bun:test'
import {
  attachEventToWireEvent,
  commandToAttach,
} from '../../src/screens/attached/attachSurface.js'
import type {
  AttachEventBody,
  WebPermissionRequest,
  WebSessionMeta,
  WebTaskSummary,
  WebTranscriptItem,
} from '../../src/webui/protocol/attachSchemas.js'
import type { WebTranscriptSnapshot } from '../../src/webui/protocol/transcriptWire.js'
import type {
  WireEvent,
  WireRequest,
  WireTask,
  WireTranscriptSnapshot,
} from '../../src/session/wire.js'

function meta(overrides: Partial<WebSessionMeta> = {}): WebSessionMeta {
  return {
    pid: 4242,
    processNonce: 'nonce',
    entrypoint: 'repl',
    sessionId: 'sess-1',
    sessionEpoch: 3,
    cwd: '/tmp',
    startedAt: 1000,
    state: 'idle',
    ...overrides,
  }
}

function transcriptItem(
  overrides: Partial<WebTranscriptItem> = {},
): WebTranscriptItem {
  return {
    id: 'm1:0',
    kind: 'assistant',
    rev: 'r1',
    timestamp: 't',
    text: 'hello',
    ...overrides,
  }
}

function transcript(): WebTranscriptSnapshot {
  return { items: [transcriptItem()], order: ['m1:0'] }
}

function permission(): WebPermissionRequest {
  return {
    requestId: 'perm-1',
    toolName: 'Bash',
    toolUseId: 'tu-1',
    description: 'run it',
    input: { command: 'ls' },
    openedAt: 55,
  }
}

function task(overrides: Partial<WebTaskSummary> = {}): WebTaskSummary {
  return {
    id: 'task-1',
    taskType: 'local_agent',
    status: 'running',
    description: 'research',
    startTime: 900,
    ...overrides,
  }
}

function isRequest(
  event: WireEvent,
): event is Extract<WireEvent, { kind: 'snapshot' }> {
  return event.kind === 'snapshot'
}

describe('attachEventToWireEvent', () => {
  test('snapshot: meta is stripped to wire fields, transcript and order pass through', () => {
    const wire = attachEventToWireEvent({
      kind: 'snapshot',
      meta: meta({ model: 'local:glm' }),
      transcript: transcript(),
      permissions: [permission()],
      todos: [],
      pendingCommands: [{ id: 'q1', text: 'hi' }],
      models: [{ value: 'local:glm', label: 'GLM' }],
      commands: [{ name: 'model', description: 'pick a model' }],
      tasks: [task()],
    })
    expect(isRequest(wire)).toBe(true)
    if (!isRequest(wire)) return
    const snapshot = wire
    expect(snapshot.meta).toEqual({
      sessionId: 'sess-1',
      sessionEpoch: 3,
      cwd: '/tmp',
      startedAt: 1000,
      model: 'local:glm',
      state: 'idle',
    })
    expect(snapshot.transcript.items).toEqual(transcript().items)
    expect(snapshot.transcript.order).toEqual(['m1:0'])
    expect(snapshot.requests).toHaveLength(1)
    expect(snapshot.requests[0]!.kind).toBe('permission')
    expect((snapshot.requests[0] as WireRequest).requestId).toBe('perm-1')
    expect(snapshot.pendingCommands).toEqual([{ id: 'q1', text: 'hi' }])
    expect(snapshot.tasks[0]!.kind).toBe('local_agent')
  })

  test('snapshot: catalog passes through when the host built one', () => {
    const wire = attachEventToWireEvent({
      kind: 'snapshot',
      meta: meta(),
      transcript: transcript(),
      permissions: [],
      todos: [],
      pendingCommands: [],
      models: [],
      commands: [],
      catalog: {
        models: [{ value: null, label: 'Default' }],
        commands: [{ name: 'clear', runsDirectly: true }],
        permissionModes: ['default', 'acceptEdits', 'plan'],
      },
    }) as Extract<WireEvent, { kind: 'snapshot' }>
    expect(wire.catalog.commands[0]!.runsDirectly).toBe(true)
    expect(wire.catalog.permissionModes).toEqual([
      'default',
      'acceptEdits',
      'plan',
    ])
  })

  test('snapshot: catalog is synthesized from models/commands when absent', () => {
    const wire = attachEventToWireEvent({
      kind: 'snapshot',
      meta: meta(),
      transcript: transcript(),
      permissions: [],
      todos: [],
      pendingCommands: [],
      models: [{ value: 'm', label: 'M' }],
      commands: [{ name: 'compact', description: 'shrink' }],
    }) as Extract<WireEvent, { kind: 'snapshot' }>
    expect(wire.catalog.models).toEqual([{ value: 'm', label: 'M' }])
    expect(wire.catalog.commands).toEqual([
      { name: 'compact', description: 'shrink' },
    ])
  })

  test('transcript delta: items map 1:1 and order fields survive', () => {
    const wire = attachEventToWireEvent({
      kind: 'transcript',
      patch: {
        type: 'delta',
        upsert: [transcriptItem()],
        remove: ['m0:0'],
        orderAppend: ['m1:0'],
      },
    }) as Extract<WireEvent, { kind: 'transcript' }>
    expect(wire.patch.type).toBe('delta')
    if (wire.patch.type !== 'delta') return
    expect(wire.patch.upsert).toEqual([transcriptItem()])
    expect(wire.patch.remove).toEqual(['m0:0'])
    expect(wire.patch.orderAppend).toEqual(['m1:0'])
  })

  test('stream frames pass through untouched', () => {
    const draft = { text: 'partial', tools: [] }
    const wire = attachEventToWireEvent({
      kind: 'stream',
      draft,
    } as AttachEventBody) as Extract<WireEvent, { kind: 'stream' }>
    expect(wire.draft).toBe(draft)
  })

  test('permission_opened/closed become wire requests with a resolved outcome', () => {
    const opened = attachEventToWireEvent({
      kind: 'permission_opened',
      request: permission(),
    }) as Extract<WireEvent, { kind: 'request_opened' }>
    expect(opened.request.kind).toBe('permission')
    expect(opened.request.toolName).toBe('Bash')

    const closed = attachEventToWireEvent({
      kind: 'permission_closed',
      requestId: 'perm-1',
      outcome: 'resolved_elsewhere',
    }) as Extract<WireEvent, { kind: 'request_closed' }>
    expect(closed.requestId).toBe('perm-1')
    expect(closed.outcome).toBe('resolved')
  })

  test('pending_commands rename to queue; tasks map; per-task frames drop', () => {
    const queue = attachEventToWireEvent({
      kind: 'pending_commands',
      commands: [{ id: 'q', text: 'x' }],
    }) as Extract<WireEvent, { kind: 'queue' }>
    expect(queue.commands).toEqual([{ id: 'q', text: 'x' }])

    const tasks = attachEventToWireEvent({
      kind: 'tasks',
      tasks: [task()],
    }) as Extract<WireEvent, { kind: 'tasks' }>
    expect((tasks.tasks[0] as WireTask).kind).toBe('local_agent')

    expect(
      attachEventToWireEvent({
        kind: 'task_transcript',
        taskId: 't',
        patch: { type: 'replace', snapshot: { items: [], order: [] } },
      }),
    ).toBeNull()
  })
})

describe('commandToAttach', () => {
  test('prompt becomes a submit carrying content, images and epoch', () => {
    const body = commandToAttach(
      {
        kind: 'prompt',
        content: 'fix it',
        images: [{ mediaType: 'image/png', data: 'aa' }],
        delivery: 'next',
        commandId: 'cmd-1',
        sessionEpoch: 7,
      },
      0,
    )
    expect('kind' in body && body.kind).toBe('submit')
    if (!('kind' in body) || body.kind !== 'submit') return
    expect(body).toEqual({
      kind: 'submit',
      commandId: 'cmd-1',
      content: 'fix it',
      images: [{ mediaType: 'image/png', data: 'aa' }],
      delivery: 'next',
      sessionEpoch: 7,
    })
  })

  test('prompt with an agentId is rejected, not misrouted', () => {
    const body = commandToAttach(
      { kind: 'prompt', content: 'x', agentId: 'agent-1' },
      0,
    )
    expect('kind' in body).toBe(false)
    if ('kind' in body) return
    expect(body.ok).toBe(false)
  })

  test('cancel, mode_set and request_respond map to their attach verbs', () => {
    expect(commandToAttach({ kind: 'cancel' }, 0)).toEqual({
      kind: 'interrupt',
    })
    expect(commandToAttach({ kind: 'mode_set', mode: 'plan' }, 0)).toEqual({
      kind: 'set_permission_mode',
      mode: 'plan',
    })
    const respond = commandToAttach(
      {
        kind: 'request_respond',
        requestId: 'perm-1',
        response: { kind: 'permission', decision: { behavior: 'allow' } },
      },
      0,
    )
    expect(respond).toEqual({
      kind: 'permission_decision',
      requestId: 'perm-1',
      decision: { behavior: 'allow' },
    })
  })

  test('non-permission request_respond is rejected', () => {
    const body = commandToAttach(
      {
        kind: 'request_respond',
        requestId: 'r',
        response: { kind: 'hook_prompt', selected: 'a' },
      },
      0,
    )
    expect('kind' in body).toBe(false)
  })

  test('rpc compact/clear ride the session as slash submits', () => {
    expect(commandToAttach({ kind: 'rpc', method: 'compact' }, 5)).toEqual({
      kind: 'submit',
      commandId: expect.any(String),
      content: '/compact',
      delivery: 'next',
      sessionEpoch: 5,
    })
    expect(commandToAttach({ kind: 'rpc', method: 'clear' }, 5)).toEqual(
      expect.objectContaining({ content: '/clear', sessionEpoch: 5 }),
    )
  })

  test('unknown rpc methods and verbs fail with a clear error', () => {
    const rpc = commandToAttach({ kind: 'rpc', method: 'queue_edit' }, 0)
    expect('kind' in rpc).toBe(false)
    const verb = commandToAttach({ kind: 'something_else' }, 0)
    expect('kind' in verb).toBe(false)
  })
})
