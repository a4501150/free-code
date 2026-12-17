/**
 * The blocking-request trays for the attached TUI client.
 *
 * Same terminal as the browser's trays: every request on the wire has one
 * answer here, sent as a `request_respond` command. The pure half — the
 * form a server schema implies, the decision an edited input builds — is
 * the browser's own `webui/client/trayViews.ts`, imported whole.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Box, Text } from '../../ink.js'
import { PermissionDialog } from '../../components/permissions/PermissionDialog.js'
import { Select } from '../../components/CustomSelect/index.js'
import { AskUserQuestionPermissionRequest } from '../../components/permissions/AskUserQuestionPermissionRequest/AskUserQuestionPermissionRequest.js'
import { ExitPlanModePermissionRequest } from '../../components/permissions/ExitPlanModePermissionRequest/ExitPlanModePermissionRequest.js'
import { PermissionRequest } from '../../components/permissions/PermissionRequest.js'
import type { ToolUseConfirm } from '../../components/permissions/PermissionRequest.js'
import { useAppState } from '../../state/AppState.js'
import { findToolByName, type ToolUseContext } from '../../Tool.js'
import { getAllBaseTools } from '../../tools.js'
import {
  elicitationContent,
  elicitationFields,
} from '../../webui/client/trayViews.js'
import type {
  WirePermissionDecision,
  WirePermissionMode,
  WireRequest,
  WireRequestResponse,
} from '../../session/wire.js'
import type { ElicitationValues } from './attachedTraysModel.js'
import {
  activateElicitationField,
  buildClassicToolUseConfirm,
  buildElicitationFieldActions,
  buildHookPromptSelectOptions,
  buildPermissionDenyDecision,
  buildPermissionTrayApproval,
  getElicitationMessage,
  getPermissionTrayActionOptions,
  getPermissionTrayModeOptions,
  getQueuedNote,
} from './attachedTraysModel.js'
import { LineInput } from './LineInput.js'

export type TraySubmit = (
  requestId: string,
  response: WireRequestResponse,
) => void

type DecisionProps = {
  request: Extract<WireRequest, { kind: 'permission' }>
  queued: number
  submit: TraySubmit
}

// ---------------------------------------------------------------------------
// Classic dialog mirrors
//
// Two requests are more than allow/deny: AskUserQuestion renders the full
// option/preview dialog and ExitPlanMode the plan approval with its
// clear-context flow. The viewer mounts the REPL's OWN components for these,
// backed by a synthesized ToolUseConfirm whose callbacks answer the wire
// request. The classic tree reads its contexts (settings, theme, keybindings,
// app state) from the viewer's providers — identical panes, one answer
// channel. The tool callbacks are wired to the request's `input` and
// decision plumbing only; everything the body renders comes from the wire.
// ---------------------------------------------------------------------------

/** The wire decision a classic dialog's onAllow/onReject map onto. */
function useClassicDecision(
  request: Extract<WireRequest, { kind: 'permission' }>,
  submit: TraySubmit,
): {
  respond: (decision: WirePermissionDecision) => void
  confirm: ToolUseConfirm
} {
  const settledRef = useRef(false)
  const respond = useCallback(
    (decision: WirePermissionDecision) => {
      // The classic dialogs call onDone/onReject/onAllow in sequence and a
      // stray second call must not answer an already-answered request.
      if (settledRef.current) return
      settledRef.current = true
      submit(request.requestId, { kind: 'permission', decision })
    },
    [request.requestId, submit],
  )

  const confirm = useMemo(
    () => buildClassicToolUseConfirm(request, respond),
    [request, respond],
  )

  return { respond, confirm }
}

function ClassicQuestionDialog({
  request,
  submit,
}: {
  request: Extract<WireRequest, { kind: 'permission' }>
  submit: TraySubmit
}): React.ReactNode {
  const { confirm } = useClassicDecision(request, submit)
  return (
    <AskUserQuestionPermissionRequest
      toolUseConfirm={confirm}
      toolUseContext={undefined as unknown as ToolUseContext}
      onDone={() => {}}
      onReject={() => {}}
      verbose={false}
    />
  )
}

function ClassicPlanDialog({
  request,
  submit,
}: {
  request: Extract<WireRequest, { kind: 'permission' }>
  submit: TraySubmit
}): React.ReactNode {
  const { confirm } = useClassicDecision(request, submit)
  const ui = request.ui
  return (
    <ExitPlanModePermissionRequest
      toolUseConfirm={confirm}
      toolUseContext={undefined as unknown as ToolUseContext}
      onDone={() => {}}
      onReject={() => {}}
      verbose={false}
      wirePlan={
        ui?.kind === 'plan'
          ? { filePath: ui.planFilePath, content: ui.planContent }
          : undefined
      }
    />
  )
}

/**
 * A base tool's permission dialog, the REPL's own: PermissionRequest
 * dispatches to the tool's renderPermissionRequest (Bash's command options,
 * Edit's diff, …), reading the ask's suggestions off the wire-carried
 * permissionResult. Only rendered when the tool resolves in this build's
 * pool — otherwise the generic form below is the honest fallback.
 */
function ClassicPermissionDialog({
  request,
  submit,
}: {
  request: Extract<WireRequest, { kind: 'permission' }>
  submit: TraySubmit
}): React.ReactNode {
  const { confirm } = useClassicDecision(request, submit)
  const tool = useMemo(
    () => findToolByName(getAllBaseTools(), request.toolName),
    [request.toolName],
  )
  // The session's own MCP clients (the shared store — the same list the
  // REPL's dialogs read), so the IDE-diff affordances decide identically.
  const mcpClients = useAppState(s => s.mcp.clients)
  if (!tool) return null
  return (
    <PermissionRequest
      toolUseConfirm={{ ...confirm, tool } as ToolUseConfirm}
      toolUseContext={
        // The dialogs read `messages` (the permission explainer's
        // context), `options.debug` (the ctrl+d debug row) and
        // `options.mcpClients` (IDE diff affordances) off the context;
        // the wire request replaced the rest of what a ToolUseContext
        // carries.
        {
          messages: [],
          options: { mcpClients },
        } as unknown as ToolUseContext
      }
      onDone={() => {}}
      onReject={() => {}}
      verbose={false}
    />
  )
}

function PermissionTray({
  request,
  queued,
  submit,
}: DecisionProps): React.ReactNode {
  const [pane, setPane] = useState<'main' | 'edit' | 'mode'>('main')
  const [editedInput, setEditedInput] = useState<string | null>(null)
  const [persist, setPersist] = useState(false)
  const [setMode, setSetMode] = useState<WirePermissionMode | null>(null)
  const [error, setError] = useState<string | null>(null)

  const ui = request.ui
  if (ui?.kind === 'question') {
    return <ClassicQuestionDialog request={request} submit={submit} />
  }
  if (ui?.kind === 'plan') {
    return <ClassicPlanDialog request={request} submit={submit} />
  }
  // A base tool the classic tree knows: its own permission dialog, the pane
  // the REPL shows. Unknown tools (MCP on an older host) keep the generic
  // form — the classic component has no renderer for them.
  if (findToolByName(getAllBaseTools(), request.toolName)) {
    return <ClassicPermissionDialog request={request} submit={submit} />
  }

  function allow(decision: WirePermissionDecision): void {
    submit(request.requestId, { kind: 'permission', decision })
  }

  function approve(): void {
    const built = buildPermissionTrayApproval({
      persist,
      setMode,
      editedInput,
      originalInput: request.input,
    })
    if (!built.ok) {
      setError(built.error)
      return
    }
    allow(built.decision)
  }

  const queuedNote = getQueuedNote(queued)

  return (
    <PermissionDialog title={`Permission${queuedNote}`} color="permission">
      <Box flexDirection="column" paddingTop={1}>
        <Text bold>{request.toolName}</Text>
        {request.description ? <Text>{request.description}</Text> : null}
        {request.blockedPath ? (
          <Text color="warning">Path: {request.blockedPath}</Text>
        ) : null}
        {request.agentId ? (
          <Text dimColor>agent {request.agentId.slice(0, 8)}</Text>
        ) : null}
        <Box maxHeight={8} overflow="hidden">
          <Text dimColor>{JSON.stringify(request.input, null, 1)}</Text>
        </Box>
        {/* The classic dialogs all ask the same question above their
            options ("Do you want to proceed?"); the tray asks it too. */}
        <Text>Do you want to proceed?</Text>
        <Text dimColor>
          persist {persist ? '✓' : '·'} · mode {setMode ?? 'unchanged'}
          {error ? ` · ${error}` : ''}
        </Text>
        {pane === 'edit' ? (
          <Box paddingTop={1}>
            <LineInput
              value={editedInput ?? JSON.stringify(request.input)}
              onChange={text => {
                setEditedInput(text)
                setError(null)
              }}
              onSubmit={() => approve()}
              onCancel={() => setPane('main')}
              placeholder="Tool input as JSON"
            />
          </Box>
        ) : pane === 'mode' ? (
          <Box paddingTop={1}>
            <Select
              options={getPermissionTrayModeOptions()}
              onChange={(value: string) => {
                setSetMode(
                  value === 'none' ? null : (value as WirePermissionMode),
                )
                setPane('main')
              }}
              onCancel={() => setPane('main')}
            />
          </Box>
        ) : (
          <Box paddingTop={1}>
            <Select
              options={getPermissionTrayActionOptions(persist)}
              onChange={(value: string) => {
                setError(null)
                switch (value) {
                  case 'allow':
                    approve()
                    return
                  case 'persist':
                    setPersist(p => !p)
                    return
                  case 'edit':
                    setPane('edit')
                    return
                  case 'mode':
                    setPane('mode')
                    return
                  case 'deny':
                    allow(buildPermissionDenyDecision())
                    return
                }
              }}
              onCancel={() => allow(buildPermissionDenyDecision())}
            />
          </Box>
        )}
      </Box>
    </PermissionDialog>
  )
}

function HookPromptTray({
  request,
  queued,
  submit,
}: {
  request: Extract<WireRequest, { kind: 'hook_prompt' }>
  queued: number
  submit: TraySubmit
}): React.ReactNode {
  const queuedNote = getQueuedNote(queued)
  return (
    <PermissionDialog title={`Hook prompt${queuedNote}`} color="permission">
      <Box flexDirection="column" paddingTop={1}>
        <Text>{request.message}</Text>
        <Box paddingTop={1}>
          <Select
            options={buildHookPromptSelectOptions(request.options)}
            onChange={(key: string) =>
              submit(request.requestId, { kind: 'hook_prompt', selected: key })
            }
            onCancel={() =>
              submit(request.requestId, {
                kind: 'hook_prompt',
                selected: request.options[0]?.key ?? '',
              })
            }
          />
        </Box>
      </Box>
    </PermissionDialog>
  )
}

type ElicitPane = 'fields' | 'text' | 'decision'

function ElicitationTray({
  request,
  queued,
  submit,
}: {
  request: Extract<WireRequest, { kind: 'elicitation' }>
  queued: number
  submit: TraySubmit
}): React.ReactNode {
  const fields = useMemo(
    () => elicitationFields(request.params),
    [request.params],
  )
  const [values, setValues] = useState<ElicitationValues>({})
  const [pane, setPane] = useState<ElicitPane>('fields')
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const message = getElicitationMessage(request.params)
  const queuedNote = getQueuedNote(queued)

  function accept(): void {
    const built = elicitationContent(fields, values)
    if (!built.ok) {
      setError(built.error)
      return
    }
    submit(request.requestId, {
      kind: 'elicitation',
      action: 'accept',
      content: built.content,
    })
  }

  const actions = buildElicitationFieldActions(fields, values)

  return (
    <PermissionDialog title={`Elicitation${queuedNote}`} color="permission">
      <Box flexDirection="column" paddingTop={1}>
        <Text bold>{request.serverName}</Text>
        {message ? <Text>{message}</Text> : null}
        {request.waiting ? (
          <Text color="warning">waiting for the browser step…</Text>
        ) : null}
        {error ? <Text color="error">{error}</Text> : null}
        {pane === 'text' && editing ? (
          <Box paddingTop={1}>
            <LineInput
              value={
                typeof values[editing] === 'string'
                  ? String(values[editing])
                  : ''
              }
              onChange={text => {
                setValues(v => ({ ...v, [editing]: text }))
                setError(null)
              }}
              onSubmit={() => setPane('fields')}
              onCancel={() => setPane('fields')}
              placeholder="value"
            />
          </Box>
        ) : (
          <Box paddingTop={1}>
            <Select
              options={actions}
              onChange={(value: string) => {
                setError(null)
                if (value.startsWith('field:')) {
                  const name = value.slice('field:'.length)
                  const field = fields.find(
                    candidate => candidate.name === name,
                  )
                  if (!field) return
                  const activation = activateElicitationField(field, values)
                  switch (activation.kind) {
                    case 'toggle-checkbox':
                      setValues(v => ({
                        ...v,
                        [name]: activation.nextValue,
                      }))
                      return
                    case 'set-select':
                      // Cycle the enum in place — the schema's own choices.
                      setValues(v => ({
                        ...v,
                        [name]: activation.nextValue,
                      }))
                      return
                    case 'edit-text':
                      setEditing(name)
                      setPane('text')
                      return
                    case 'noop':
                      return
                  }
                }
                switch (value) {
                  case 'accept':
                    accept()
                    return
                  case 'decline':
                    submit(request.requestId, {
                      kind: 'elicitation',
                      action: 'decline',
                    })
                    return
                  case 'cancel':
                    submit(request.requestId, {
                      kind: 'elicitation',
                      action: 'cancel',
                    })
                    return
                }
              }}
              onCancel={() =>
                submit(request.requestId, {
                  kind: 'elicitation',
                  action: 'cancel',
                })
              }
            />
          </Box>
        )}
      </Box>
    </PermissionDialog>
  )
}

/**
 * One active tray at a time, oldest request first — the same discipline the
 * browser's shell keeps, so requests stack visibly and retire on close.
 */
export function AttachedTrays({
  requests,
  submit,
}: {
  requests: WireRequest[]
  submit: TraySubmit
}): React.ReactNode {
  const active = requests[0]
  if (!active) return null
  const queued = requests.length
  if (active.kind === 'permission') {
    return <PermissionTray request={active} queued={queued} submit={submit} />
  }
  if (active.kind === 'hook_prompt') {
    return <HookPromptTray request={active} queued={queued} submit={submit} />
  }
  return <ElicitationTray request={active} queued={queued} submit={submit} />
}
