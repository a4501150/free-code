import type { ToolUseConfirm } from '../../components/permissions/PermissionRequest.js'
import type { PermissionUpdate } from '../../utils/permissions/PermissionUpdateSchema.js'
import type {
  WirePermissionDecision,
  WirePermissionMode,
  WireRequest,
} from '../../session/wire.js'
import {
  ALLOW_SET_MODES,
  elicitationFields,
  buildAllowDecision,
  type ElicitationValues,
} from '../../webui/client/trayViews.js'

export type { PermissionUpdate }
export type { ElicitationValues } from '../../webui/client/trayViews.js'

export type PermissionWireRequest = Extract<WireRequest, { kind: 'permission' }>

export type ElicitationField = ReturnType<typeof elicitationFields>[number]

export function getQueuedNote(queued: number): string {
  return queued > 1 ? ` (+${queued - 1} waiting)` : ''
}

export function buildClassicToolUseConfirm(
  request: PermissionWireRequest,
  respond: (decision: WirePermissionDecision) => void,
): ToolUseConfirm {
  return {
    // The dialog bodies consume `input`, `onAllow`, `onReject` and
    // `permissionResult`; the rest of the ToolUseConfirm shape exists
    // for the REPL's queue bookkeeping, which the wire request replaced.
    assistantMessage: { message: { usage: undefined } },
    // The dialog headers label the call with the tool use's own
    // description; the wire's `description` is the ask's message.
    description:
      (request.input?.description as string | undefined) ?? request.description,
    input: request.input,
    toolUseID: request.toolUseId,
    permissionResult: {
      behavior: 'ask',
      message: request.description,
      // The suggested-rule options the classic dialogs offer
      // ("always allow access to …"); absent on an older host.
      ...(request.suggestions ? { suggestions: request.suggestions } : {}),
      ...(request.subcommandResults
        ? { decisionReason: { type: 'subcommandResults' } }
        : {}),
    },
    permissionPromptStartTimeMs: request.openedAt,
    onUserInteraction: () => {},
    onAbort: () => respond({ behavior: 'deny' }),
    recheckPermission: async () => {},
    onAllow: (
      updatedInput: Record<string, unknown>,
      permissionUpdates: PermissionUpdate[],
      feedback?: string,
    ) => {
      const modeUpdate = permissionUpdates?.find(
        update => update.type === 'setMode',
      )
      const merged = { ...request.input, ...(updatedInput ?? {}) }
      respond({
        behavior: 'allow',
        updatedInput: merged,
        setMode:
          (modeUpdate as { mode?: WirePermissionMode } | undefined)?.mode ??
          undefined,
        feedback,
        // Rule updates ("always allow this prefix/directory") ride the
        // decision; the host applies them session-scoped.
        updates: permissionUpdates ?? [],
      })
    },
    onReject: (feedback?: string) =>
      // An absent message IS the bare reject — the host composes the
      // standard STOP text (and the interrupt) the classic dialog's
      // cancelAndAbort produces; inventing a placeholder here would
      // reach the model as user feedback.
      respond({
        behavior: 'deny',
        ...(feedback ? { message: feedback } : {}),
      }),
  } as unknown as ToolUseConfirm
}

export function buildPermissionTrayApproval({
  persist,
  setMode,
  editedInput,
  originalInput,
}: {
  persist: boolean
  setMode: WirePermissionMode | null
  editedInput: string | null
  originalInput: Record<string, unknown>
}) {
  return buildAllowDecision({
    persist,
    setMode,
    editedInput,
    originalInput,
  })
}

export function getPermissionTrayModeOptions(): Array<{
  label: string
  value: string
}> {
  return [
    ...ALLOW_SET_MODES.map(mode => ({
      label: `allow + switch to ${mode}`,
      value: mode,
    })),
    { label: 'no mode change', value: 'none' },
  ]
}

export function getPermissionTrayActionOptions(
  persist: boolean,
): Array<{ label: string; value: string }> {
  return [
    { label: 'Allow', value: 'allow' },
    {
      label: persist
        ? 'stop asking this session (off)'
        : 'stop asking this session (on)',
      value: 'persist',
    },
    { label: 'edit tool input…', value: 'edit' },
    { label: 'allow + change mode…', value: 'mode' },
    { label: 'Deny', value: 'deny' },
  ]
}

export function buildPermissionDenyDecision(): WirePermissionDecision {
  return { behavior: 'deny' }
}

export function buildElicitationFieldActions(
  fields: ElicitationField[],
  values: ElicitationValues,
): Array<{
  label: string
  value: string
  description?: string
}> {
  const actions: Array<{
    label: string
    value: string
    description?: string
  }> = []
  fields.forEach((field, i) => {
    const shown =
      field.type === 'checkbox'
        ? values[field.name] === true
          ? '✓'
          : '·'
        : typeof values[field.name] === 'string' && values[field.name]
          ? String(values[field.name])
          : '(empty)'
    actions.push({
      label: `${i + 1}. ${field.label}${field.required ? ' *' : ''}`,
      value: `field:${field.name}`,
      description: `${shown}${field.description ? ` — ${field.description}` : ''}`,
    })
  })
  actions.push(
    { label: 'Accept', value: 'accept' },
    { label: 'Decline', value: 'decline' },
    { label: 'Cancel', value: 'cancel' },
  )
  return actions
}

export type ElicitationFieldActivation =
  | { kind: 'toggle-checkbox'; nextValue: boolean }
  | { kind: 'set-select'; nextValue: string }
  | { kind: 'edit-text' }
  | { kind: 'noop' }

export function activateElicitationField(
  field: ElicitationField,
  values: ElicitationValues,
): ElicitationFieldActivation {
  if (field.type === 'checkbox') {
    return { kind: 'toggle-checkbox', nextValue: values[field.name] !== true }
  }
  if (field.type === 'select') {
    const choices = field.options ?? []
    if (choices.length === 0) return { kind: 'noop' }
    const at = choices.indexOf(String(values[field.name] ?? ''))
    const nextValue = choices[(at + 1) % choices.length]!
    return { kind: 'set-select', nextValue }
  }
  return { kind: 'edit-text' }
}

export function getElicitationMessage(params: unknown): string | undefined {
  return (params as { message?: string } | null)?.message
}

export function buildHookPromptSelectOptions(
  options: Array<{ label: string; key: string; description?: string }>,
): Array<{ label: string; value: string; description?: string }> {
  return options.map(option => ({
    label: option.label,
    value: option.key,
    description: option.description,
  }))
}
