// shouldHideAttachmentInUI and the unseen-divider filter in
// FullscreenLayout.tsx must agree about which rows are hidden, or the divider
// anchors to a row the transcript skips.
import { feature } from 'bun:bundle'
import type { Attachment } from 'src/utils/attachments.js'
import type {
  Message,
  NormalizedMessage,
  RenderableMessage,
} from '../../types/message.js'
import {
  attachmentHasSystemReminder,
  formatSessionHandoverTitle,
  getContentText,
  isSystemReminderText,
  isTaskNotificationText,
} from '../../utils/messages.js'
import { getDisplayPath } from '../../utils/file.js'

/**
 * Attachment types that AttachmentMessageContent renders as `null` — they
 * contribute no summary line of their own. They are not necessarily invisible:
 * when injected context is shown, AttachmentMessage wraps them in a system
 * reminder row, and that row is then the attachment's only row.
 *
 * Sync is enforced by TypeScript: AttachmentMessage's switch `default:` branch
 * asserts `attachment.type satisfies AttachmentWithoutSummaryLine`. Adding a
 * new Attachment type without either a case or an entry here will fail
 * typecheck.
 */
const TYPES_WITHOUT_SUMMARY_LINE = [
  'hook_success',
  'hook_additional_context',
  'hook_cancelled',
  'command_permissions',
  'agent_mention',
  'budget_usd',
  'critical_system_reminder',
  'opened_file_in_ide',
  'plan_mode',
  'plan_mode_exit',
  'plan_mode_reentry',
  'structured_output',
  'deferred_tools_delta',
  'mcp_tools_delta',
  'mcp_instructions_delta',
  'session_guidance',
  'assistant_mode',
  'coordinator_mode',
  'git_instructions',
  'token_usage',
  'ultrathink_effort',
  'max_turns_reached',
  'companion_intro',
  'date_change',
  'user_context_snapshot',
  'user_context_delta',
  'stale_task_list',
  'poll_brake',
] as const satisfies readonly Attachment['type'][]

// Exhaustiveness type: keep 'verify_plan_reminder' in the type union so the
// satisfies AttachmentWithoutSummaryLine assertion in AttachmentMessage's
// switch default still passes when VERIFY_PLAN is compiled out.
export type AttachmentWithoutSummaryLine =
  | (typeof TYPES_WITHOUT_SUMMARY_LINE)[number]
  | 'verify_plan_reminder'

const ATTACHMENTS_WITHOUT_SUMMARY_LINE: ReadonlySet<Attachment['type']> =
  new Set<Attachment['type']>([
    ...TYPES_WITHOUT_SUMMARY_LINE,
    ...(feature('VERIFY_PLAN') ? ['verify_plan_reminder' as const] : []),
  ])

/**
 * True when AttachmentMessageContent renders nothing for this attachment, so
 * any row the attachment does produce (the injected-context reminder) owns the
 * leading margin.
 */
export function rendersNoSummaryLine(attachment: Attachment): boolean {
  if (ATTACHMENTS_WITHOUT_SUMMARY_LINE.has(attachment.type)) return true
  // Types that are absent from the set above but still hit an early
  // `return null` in AttachmentMessageContent's switch. Only conditions that
  // are stable per attachment belong here — a verbose-dependent branch would
  // make the margin flip with ctrl+r.
  switch (attachment.type) {
    case 'agent_listing_delta':
      return attachment.isInitial || attachment.addedTypes.length === 0
    case 'skill_listing':
      return attachment.isInitial
    case 'invoked_skills':
      return attachment.skills.length === 0
    default:
      return false
  }
}

/**
 * The set half of rendersNoSummaryLine, by type name alone — for callers
 * holding a wire attachment whose shape is not the full Attachment union
 * (the attached-session transcript skips these rows without reading the
 * per-type fields the full predicate checks).
 */
export function typeHasNoSummaryLine(type: string): boolean {
  return ATTACHMENTS_WITHOUT_SUMMARY_LINE.has(type as Attachment['type'])
}

/**
 * A queued task notification renders its own detail through
 * UserAgentNotificationMessage. normalizeAttachmentForAPI additionally wraps it
 * in a system reminder, so AttachmentMessage skips the generic reminder row.
 */
export function isQueuedTaskNotification(attachment: Attachment): boolean {
  if (attachment.type !== 'queued_command') return false
  const text =
    typeof attachment.prompt === 'string'
      ? attachment.prompt
      : getContentText(attachment.prompt) || ''
  return isTaskNotificationText(text)
}

type PathAttachment = Extract<
  Attachment,
  {
    type:
      | 'file'
      | 'already_read_file'
      | 'compact_file_reference'
      | 'nested_memory'
      | 'pdf_reference'
  }
>
type HandoverAttachment = Extract<Attachment, { type: 'session_handover' }>
type PlanReferenceAttachment = Extract<
  Attachment,
  { type: 'plan_file_reference' }
>

function pathReminderLabel(attachment: PathAttachment): string {
  return `System reminder · ${attachment.type} ${attachment.displayPath}`
}

/**
 * Attachments whose summary line duplicates the reminder body: when injected
 * context is on they render as one System reminder row (path in the label,
 * body on click) instead of a summary line plus a reminder row.
 */
const REMINDER_ONLY_ATTACHMENT_LABELS: Partial<
  Record<Attachment['type'], (attachment: Attachment) => string>
> = {
  session_handover: attachment =>
    `System reminder · ${formatSessionHandoverTitle((attachment as HandoverAttachment).fromSessionId)}`,
  file: attachment => pathReminderLabel(attachment as PathAttachment),
  already_read_file: attachment =>
    pathReminderLabel(attachment as PathAttachment),
  compact_file_reference: attachment =>
    pathReminderLabel(attachment as PathAttachment),
  nested_memory: attachment => pathReminderLabel(attachment as PathAttachment),
  pdf_reference: attachment => pathReminderLabel(attachment as PathAttachment),
  plan_file_reference: attachment =>
    `System reminder · plan_file_reference ${getDisplayPath((attachment as PlanReferenceAttachment).planFilePath)}`,
  skill_listing: () => 'System reminder · skill_listing',
  invoked_skills: () => 'System reminder · invoked_skills',
}

export function isReminderOnlyAttachment(attachment: Attachment): boolean {
  return attachment.type in REMINDER_ONLY_ATTACHMENT_LABELS
}

export function getSystemReminderRowLabel(attachment: Attachment): string {
  if (attachment.type === 'user_context_snapshot' && attachment.domain) {
    return `System reminder · ${attachment.type} (${attachment.domain})`
  }
  const label = REMINDER_ONLY_ATTACHMENT_LABELS[attachment.type]
  return label ? label(attachment) : `System reminder · ${attachment.type}`
}

/** Whether this row's last rendered element is a collapsed injected-context row. */
function endsWithInjectedContextRow(
  msg: RenderableMessage,
  showInjectedContext: boolean,
): boolean {
  if (!showInjectedContext) return false
  if (msg.type === 'attachment') {
    return (
      !isQueuedTaskNotification(msg.attachment) &&
      attachmentHasSystemReminder(msg.attachment)
    )
  }
  if (msg.type !== 'user' || !msg.isMeta) return false
  const block = msg.message.content[0]
  return block?.type === 'text' && isSystemReminderText(block.text)
}

/** Whether this row's first rendered element is a collapsed injected-context row. */
function startsWithInjectedContextRow(
  msg: RenderableMessage,
  showInjectedContext: boolean,
): boolean {
  if (!endsWithInjectedContextRow(msg, showInjectedContext)) return false
  return (
    msg.type !== 'attachment' ||
    rendersNoSummaryLine(msg.attachment) ||
    isReminderOnlyAttachment(msg.attachment)
  )
}

/**
 * Injected-context rows pack together: only the first of a run takes the blank
 * line above it, so a session opening with several reminders reads as one
 * block instead of a ladder of alternating gaps.
 */
export function isInjectedContextContinuation(
  msg: RenderableMessage,
  previous: RenderableMessage | undefined,
  showInjectedContext: boolean,
): boolean {
  if (!previous) return false
  return (
    startsWithInjectedContextRow(msg, showInjectedContext) &&
    endsWithInjectedContextRow(previous, showInjectedContext)
  )
}

/**
 * Whether the transcript should drop this message entirely. Callers must filter
 * BEFORE counting and before the render cap, so invisible entries don't inflate
 * the "N messages" count or eat into the render budget (CC-724).
 *
 * An attachment with no summary line is still kept when injected context is
 * visible and it actually contributes a system reminder — that reminder becomes
 * the row's collapsible body. Types that contribute nothing
 * (command_permissions, hook_cancelled, structured_output, …) stay hidden.
 */
export function shouldHideAttachmentInUI(
  msg: Message | NormalizedMessage,
  showInjectedContext: boolean,
): boolean {
  if (msg.type !== 'attachment') return false
  if (!rendersNoSummaryLine(msg.attachment)) return false
  if (!showInjectedContext) return true
  return !attachmentHasSystemReminder(msg.attachment)
}
