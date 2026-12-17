/**
 * Internal transcript -> wire transcript serialization (v2).
 *
 * Successor of `webui/protocol/transcriptWire.ts`. Same proven skeleton —
 * flatten to one item per content block, fingerprint each item so patches
 * apply idempotently, diff with an append fast path — plus what parity
 * required: progress messages are items now (keyed so in-place replacement
 * keeps a stable id), and attachments carry `type` + `display` (render
 * everywhere) with `data` as a progressive enhancement for rich renderers.
 *
 * Like its predecessor: a live transcript comes wholly through the stream.
 * Never splice a disk snapshot to a stream tail.
 */

import type { Message } from '../types/message.js'
import type {
  DomainContentBlock,
  DomainUserContentBlock,
} from '../types/domain.js'
import type { Attachment } from '../utils/attachments.js'
import stripAnsi from 'strip-ansi'
import {
  extractTag,
  getAttachmentSystemReminderBodies,
  NO_RESPONSE_REQUESTED,
} from '../utils/messages.js'
import { unescapeXml } from '../utils/xml.js'
import {
  COMMAND_ARGS_TAG,
  COMMAND_MESSAGE_TAG,
  COMMAND_NAME_TAG,
  MONITOR_OUTPUT_TAG,
  STATUS_TAG,
  SUMMARY_TAG,
  SYSTEM_REMINDER_TAG,
  TASK_ID_TAG,
  TASK_NOTIFICATION_REMINDER_TYPE,
  TASK_NOTIFICATION_TAG,
  TASK_TYPE_TAG,
  TOOL_USE_ID_TAG,
} from '../constants/xml.js'
import type {
  WireAttachmentPayload,
  WireItem,
  WireTaskNotification,
} from './wire.js'
import type * as WireTypes from './wire.js'

const MAX_TEXT_BYTES = 64 * 1024

/**
 * FNV-1a. Not cryptographic: this only has to change when content changes,
 * and it runs on every streaming delta, so speed matters more than collision
 * resistance. (Same choice as the v1 projector, for the same reason.)
 */
function fingerprint(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

function clip(text: string): string {
  return text.length > MAX_TEXT_BYTES
    ? `${text.slice(0, MAX_TEXT_BYTES)}\n… truncated`
    : text
}

function finish(item: Omit<WireItem, 'rev'>): WireItem {
  // Hash everything except the id, so a resumed message with the same content
  // does not look changed.
  const { id: _id, ...rest } = item
  return { ...item, rev: fingerprint(JSON.stringify(rest)) }
}

/**
 * Strips synthetic XML-like tags from user message text (unchanged from v1:
 * a remote renderer receives plain text, so the tags go or get unwrapped at
 * the boundary).
 */
const STRIP_TAGS = [
  'command-name',
  'command-message',
  'command-args',
  'local-command-caveat',
  'bash-input',
  'system-reminder',
  'skill-format',
]
const UNWRAP_TAGS = [
  'local-command-stdout',
  'local-command-stderr',
  'bash-stdout',
  'bash-stderr',
]
function stripSyntheticTags(text: string): string {
  let result = text
  for (const tag of STRIP_TAGS) {
    result = result.replace(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, 'g'), '')
  }
  for (const tag of UNWRAP_TAGS) {
    result = result.replace(
      new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'),
      '$1',
    )
  }
  // Local commands style their output with chalk for the terminal (e.g. the
  // /model breadcrumb bolds the model name); the escapes would reach the
  // browser as stray control characters, so strip them at this boundary.
  return stripAnsi(result).trim()
}

/**
 * Recognize the synthetic slash-command input message (formatCommandInputTags
 * in messages.ts, and the skill-loading variants, all of which the classic
 * UserTextMessage dispatches to its command row). Stripping the tags would
 * erase the row entirely — the command never reaches the model, so the only
 * content was the tags — so it is carried as a `commandInput` item with a
 * tagless `/name args` text instead. The predicate mirrors the REPL's: the
 * text starts with one of the name/message tags and the command-message tag
 * is present.
 */
function commandInputFromText(
  text: string,
): { name: string; args?: string } | undefined {
  const trimmed = text.trimStart()
  if (
    !(
      trimmed.startsWith(`<${COMMAND_NAME_TAG}>`) ||
      trimmed.startsWith(`<${COMMAND_MESSAGE_TAG}>`)
    ) ||
    !trimmed.includes(`<${COMMAND_MESSAGE_TAG}>`)
  )
    return undefined
  const raw =
    extractTag(text, COMMAND_NAME_TAG) ?? extractTag(text, COMMAND_MESSAGE_TAG)
  const name = raw?.replace(/^\//, '').trim()
  if (!name) return undefined
  const args = extractTag(text, COMMAND_ARGS_TAG)?.trim()
  return { name, ...(args ? { args } : {}) }
}

type WireItemBase = Omit<Partial<WireItem>, 'id' | 'kind' | 'text' | 'rev'>

/**
 * A local command's rendered output rides the transcript as a plain user
 * message wrapped in `<local-command-stdout>` (the REPL's UserTextMessage
 * dispatch keys on that prefix to draw the `⎿` output block). Unwrapping it
 * here would hand the viewer bare text and silently drop the block, so the
 * row is converted to the system/local_command shape the classic dispatcher
 * uses for the same output, with the raw tags kept.
 */
function localCommandOutputItem(
  base: WireItemBase,
  id: string,
  text: string,
): WireItem | undefined {
  const trimmed = text.trimStart()
  if (
    !trimmed.startsWith('<local-command-stdout>') &&
    !trimmed.startsWith('<local-command-stderr>')
  ) {
    return undefined
  }
  // Commands with no output (e.g. /clear) drop the row entirely rather than
  // show a literal empty tag in the browser.
  const inner = stripAnsi(
    trimmed.replace(
      /<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>/g,
      '$1',
    ),
  ).trim()
  if (!inner) return undefined
  return finish({
    ...base,
    id,
    kind: 'system',
    // The tags stay (the client routes on the prefix); the chalk escapes
    // their content carries would reach the browser as stray control
    // characters, so strip them at this boundary.
    text: clip(stripAnsi(trimmed)),
    subtype: 'local_command',
    level: 'info',
  } as Omit<WireItem, 'rev'>)
}

function commandInputItem(
  base: WireItemBase,
  id: string,
  commandInput: { name: string; args?: string },
): WireItem {
  return finish({
    ...base,
    id,
    kind: 'user',
    text: clip(
      commandInput.args
        ? `/${commandInput.name} ${commandInput.args}`
        : `/${commandInput.name}`,
    ),
    commandInput,
  } as Omit<WireItem, 'rev'>)
}

/**
 * Attachment -> wire payload. `display` is computed for EVERY type (the
 * fallback one-liner is the type name, as v1 sent), so a brand-new internal
 * attachment type still renders remotely the moment it ships. `data` is
 * whitelisted per type: only fields a remote renderer actually consumes,
 * JSON-safe, never live handles or file contents beyond what the item shows.
 */
/**
 * Thinking duration stamped on the message at reasoning content_block_stop
 * (see `handleMessageFromStream`); absent when the host never measured one.
 */
function thinkingDurationMs(message: Message): number | undefined {
  const v = (message as unknown as { thinkingDurationMs?: unknown })
    .thinkingDurationMs
  return typeof v === 'number' ? v : undefined
}

function attachmentPayload(att: Record<string, any>): WireAttachmentPayload {
  const payload = attachmentFieldsFor(att)
  // The same derivation the classic REPL transcript does per render: the
  // reminder bodies an attachment injects. On the wire they let a remote
  // client show the classic collapsed row — real line count, expandable.
  try {
    const bodies = getAttachmentSystemReminderBodies(
      att as unknown as Attachment,
    )
    if (bodies.length > 0) payload.reminder = bodies.join('\n\n')
  } catch {
    // A shape from another version: the row falls back to `display`.
  }
  return payload
}

function attachmentFieldsFor(att: Record<string, any>): WireAttachmentPayload {
  const type = String(att.type ?? 'unknown')
  switch (type) {
    case 'file':
    case 'already_read_file':
    case 'compact_file_reference': {
      const path = String(att.displayPath ?? att.filename ?? '')
      return {
        type,
        display: path,
        data: { path, truncated: att.truncated === true },
      }
    }
    case 'pdf_reference':
      return {
        type,
        display: String(att.displayPath ?? att.filename ?? ''),
        data: {
          pageCount: att.pageCount,
          fileSize: att.fileSize,
          path: att.displayPath,
        },
      }
    case 'edited_text_file':
      return {
        type,
        display: String(att.filename ?? ''),
        data: { path: att.filename, snippet: clip(String(att.snippet ?? '')) },
      }
    case 'directory':
      return {
        type,
        display: String(att.displayPath ?? att.path ?? ''),
        data: {
          path: att.displayPath ?? att.path,
          listing: clip(String(att.content ?? '')),
        },
      }
    case 'diagnostics': {
      const files = Array.isArray(att.files) ? att.files : []
      const count = files.reduce(
        (n: number, f: any) =>
          n + (Array.isArray(f?.diagnostics) ? f.diagnostics.length : 0),
        0,
      )
      return {
        type,
        display: `${count} diagnostic${count === 1 ? '' : 's'}`,
        data: { files: att.files, isNew: att.isNew },
      }
    }
    case 'task_status':
      return {
        type,
        display: `${att.taskId}: ${att.status}`,
        data: {
          taskId: att.taskId,
          taskType: att.taskType,
          status: att.status,
          description: att.description,
          deltaSummary: att.deltaSummary ?? null,
        },
      }
    case 'token_usage':
    case 'budget_usd':
      return {
        type,
        display: `${att.used}/${att.total} (${
          type === 'token_usage' ? 'tokens' : 'USD'
        })`,
        data: { used: att.used, total: att.total, remaining: att.remaining },
      }
    case 'critical_system_reminder':
      return { type, display: clip(String(att.content ?? '')) }
    case 'plan_mode':
      return {
        type,
        display: 'plan mode',
        data: {
          reminderType: att.reminderType,
          planFilePath: att.planFilePath,
          planExists: att.planExists,
        },
      }
    case 'plan_mode_exit':
    case 'plan_mode_reentry':
      return {
        type,
        display: 'plan mode change',
        data: { path: att.planFilePath },
      }
    case 'hook_system_message':
      return {
        type,
        display: clip(String(att.content ?? '')),
        data: { hookName: att.hookName, hookEvent: att.hookEvent },
      }
    case 'mcp_resource':
      return {
        type,
        display: `${att.server}: ${att.name ?? att.uri}`,
        data: {
          server: att.server,
          uri: att.uri,
          name: att.name,
          description: att.description,
        },
      }
    case 'command_permissions':
      return {
        type,
        display: `permissions: ${(att.allowedTools ?? []).join(', ')}`,
        data: { allowedTools: att.allowedTools, model: att.model },
      }
    case 'structured_output':
      return { type, display: 'structured output', data: att.data }
    default:
      return { type, display: type }
  }
}

/**
 * Parses a task-notification block into card fields, server-side, so no
 * browser parses XML. Tolerates all storage shapes: the unified
 * `<system-reminder type="task_notification">` envelope as written by
 * `renderTaskNotificationBlock` (idle drain), the same envelope behind a
 * prose prefix from a mid-turn drain, and legacy transcript rows that
 * self-wrap in `<task-notification>`. Trailing guidance prose after the
 * closing tag is dropped — it is written for the model.
 */
export function parseTaskNotification(
  text: string,
): WireTaskNotification | null {
  // Cheap gate first: this runs for every user item on every publish.
  if (
    !text.includes(`<${TASK_NOTIFICATION_TAG}`) &&
    !text.includes(TASK_NOTIFICATION_REMINDER_TYPE)
  ) {
    return null
  }
  let body = text.trim()
  const reminder = extractTag(body, SYSTEM_REMINDER_TAG)
  if (reminder) body = reminder.trim()
  body = body.replace(/^A background agent completed a task:\n?/, '').trim()
  // Legacy rows carry an inner <task-notification> wrapper; unified rows put
  // the fields directly in the reminder body.
  const block = extractTag(body, TASK_NOTIFICATION_TAG) ?? body

  const taskId = extractTag(block, TASK_ID_TAG)?.trim()
  // Escaped inside the block (renderTaskNotificationBlock); wire consumers
  // render it as plain text, so restore the raw characters here.
  const summary = unescapeXml(extractTag(block, SUMMARY_TAG)?.trim() ?? '')
  const rawStatus = extractTag(block, STATUS_TAG)?.trim()
  const status =
    rawStatus === 'completed' ||
    rawStatus === 'failed' ||
    rawStatus === 'killed'
      ? rawStatus
      : undefined
  const notification: WireTaskNotification = {
    summary,
    ...(taskId ? { taskId } : {}),
    ...(extractTag(block, TOOL_USE_ID_TAG)?.trim()
      ? { toolUseId: extractTag(block, TOOL_USE_ID_TAG)!.trim() }
      : {}),
    ...(extractTag(block, TASK_TYPE_TAG)?.trim()
      ? { taskType: extractTag(block, TASK_TYPE_TAG)!.trim() }
      : {}),
    ...(status ? { status } : {}),
  }
  if (!taskId && !summary) {
    // A recognized wrapper with nothing readable inside. Keep the original
    // text so the card shows something instead of an empty shell.
    notification.raw = text.trim()
    return notification
  }
  const result = extractTag(block, 'result')?.trim()
  if (result) notification.result = clip(result)
  const usageBlock = extractTag(block, 'usage')
  if (usageBlock) {
    const usage: NonNullable<WireTaskNotification['usage']> = {}
    const tokens = Number(extractTag(usageBlock, 'total_tokens')?.trim())
    const toolUses = Number(extractTag(usageBlock, 'tool_uses')?.trim())
    const durationMs = Number(extractTag(usageBlock, 'duration_ms')?.trim())
    if (Number.isFinite(tokens)) usage.totalTokens = tokens
    if (Number.isFinite(toolUses)) usage.toolUses = toolUses
    if (Number.isFinite(durationMs)) usage.durationMs = durationMs
    if (Object.keys(usage).length) notification.usage = usage
  }
  const outputTail = extractTag(block, MONITOR_OUTPUT_TAG)?.trim()
  if (outputTail) notification.outputTail = clip(outputTail)
  return notification
}

/** The one-line reason a user item becomes a notification item, if any. */
function userNotificationText(
  message: Message & { type: 'user' },
): string | undefined {
  const content = message.message.content
  const text =
    typeof content === 'string'
      ? content
      : content.length === 1 && content[0]?.type === 'text'
        ? content[0].text
        : undefined
  if (text !== undefined && parseTaskNotification(text)) return text
  // Notices stamped with an origin but no longer shaped like the block (an
  // older or damaged record) still deserve the card, with the raw text inside.
  if (message.origin?.kind === 'task-notification' && text !== undefined)
    return text
  return undefined
}

function userBlockItems(message: Message & { type: 'user' }): WireItem[] {
  // Compact summaries are internal continuation context, not user-facing.
  if ((message as { isCompactSummary?: boolean }).isCompactSummary) {
    return [
      finish({
        id: `${message.uuid}:0`,
        kind: 'user',
        timestamp: message.timestamp,
        isMeta: true,
        text: 'Conversation compacted',
      }),
    ]
  }

  const content = message.message.content
  const base = {
    timestamp: message.timestamp,
    isMeta:
      message.isMeta === true ||
      (message as { isVisibleInTranscriptOnly?: boolean })
        .isVisibleInTranscriptOnly === true
        ? true
        : undefined,
    isSidechain: message.isSidechain,
    agentId: message.agentId,
  }

  // A background-task notice renders as a card, not a user bubble, so the
  // raw XML never reaches the client.
  const notificationText = userNotificationText(message)
  if (notificationText !== undefined) {
    const parsed =
      parseTaskNotification(notificationText) ??
      ({ summary: '', raw: notificationText.trim() } as WireTaskNotification)
    return [
      finish({
        ...base,
        id: `${message.uuid}:0`,
        kind: 'notification',
        notification: parsed,
      }),
    ]
  }

  if (typeof content === 'string') {
    const commandInput = commandInputFromText(content)
    if (commandInput) {
      return [commandInputItem(base, `${message.uuid}:0`, commandInput)]
    }
    const localOutput = localCommandOutputItem(
      base,
      `${message.uuid}:0`,
      content,
    )
    if (localOutput) return [localOutput]
    const cleaned = stripSyntheticTags(content)
    if (!cleaned) return []
    return [
      finish({
        ...base,
        id: `${message.uuid}:0`,
        kind: 'user',
        text: clip(cleaned),
      }),
    ]
  }

  const items: WireItem[] = []
  let imageOrdinal = 0
  content.forEach((block: DomainUserContentBlock, index) => {
    const id = `${message.uuid}:${index}`
    switch (block.type) {
      case 'text': {
        const commandInput = commandInputFromText(block.text)
        if (commandInput) {
          items.push(commandInputItem(base, id, commandInput))
          break
        }
        const localOutput = localCommandOutputItem(base, id, block.text)
        if (localOutput) {
          items.push(localOutput)
          break
        }
        const cleaned = stripSyntheticTags(block.text)
        if (!cleaned) break
        items.push(finish({ ...base, id, kind: 'user', text: clip(cleaned) }))
        break
      }
      case 'tool_result': {
        const raw = block.content
        const text =
          typeof raw === 'string'
            ? raw
            : Array.isArray(raw)
              ? raw
                  .map(part =>
                    part.type === 'text' ? part.text : `[${part.type}]`,
                  )
                  .join('\n')
              : ''
        // Image parts stay out of the text like they do for user blocks: the
        // reader fetches the bytes by id when it opens one. The part index
        // rides on the id because a block can hold several images.
        const images: NonNullable<WireItem['images']> = []
        if (Array.isArray(raw)) {
          raw.forEach((part, partIndex) => {
            if (part.type !== 'image') return
            const source = (part as { source?: Record<string, unknown> }).source
            if (source?.type !== 'base64') return
            images.push({
              id: `${id}:${partIndex}`,
              mediaType:
                typeof source.media_type === 'string' ? source.media_type : '',
              bytes: typeof source.data === 'string' ? source.data.length : 0,
            })
          })
        }
        // An agent tool's receipt carries `agentId: <id>` in its text (launch
        // receipt and completion trailer). Surfacing it on the item is what
        // lets a remote client offer the sidechain drill-down for the call
        // the receipt answers — the tool_use block itself never learns the id.
        const agentReceipt = /agentId: ([A-Za-z0-9_-]{8,})/.exec(text)
        items.push(
          finish({
            ...base,
            id,
            kind: 'tool_result',
            text: clip(text),
            toolUseId: block.tool_use_id,
            isError: block.is_error === true ? true : undefined,
            ...(images.length ? { images } : {}),
            // The structured result rides with its block: the classic
            // result bodies (Bash output, Edit diffs, …) render from this
            // value, not from the model-facing text. It is JSON-safe by
            // contract — the transcript file round-trips it on resume.
            ...(message.toolUseResult === undefined
              ? {}
              : { toolUseResult: message.toolUseResult }),
            // Only when found: a sidechain's own tool_result already carries
            // its agent's id via `base`, which an unconditional key would
            // overwrite with undefined.
            ...(agentReceipt ? { agentId: agentReceipt[1] } : {}),
          }),
        )
        break
      }
      case 'image': {
        imageOrdinal += 1
        const source = block.source
        const base64 = source.type === 'base64' ? source.data : ''
        const mediaType = source.type === 'base64' ? source.media_type : ''
        items.push({
          ...base,
          id,
          kind: 'user',
          text: `[image ${imageOrdinal}]`,
          ...(base64 ? { image: { mediaType, bytes: base64.length } } : {}),
          // Not `finish()`, which hashes every character of the item. This runs
          // on every publish, and an image block never changes in place, so its
          // media type and size already identify it.
          rev: fingerprint(`image:${mediaType}:${base64.length}`),
        })
        break
      }
      default:
        items.push(
          finish({ ...base, id, kind: 'user', text: `[${block.type}]` }),
        )
    }
  })
  return items
}

function assistantBlockItems(
  message: Message & { type: 'assistant' },
): WireItem[] {
  const base = {
    timestamp: message.timestamp,
    isMeta: message.isMeta === true ? true : undefined,
    isSidechain: message.isSidechain,
    agentId: message.agentId,
    model: message.message.model,
    messageId: message.message.id,
  }

  const items: WireItem[] = []
  message.message.content.forEach((block: DomainContentBlock, index) => {
    const id = `${message.uuid}:${index}`
    switch (block.type) {
      case 'text':
        // A sentinel the API layer or conversation recovery injects so the
        // transcript stays valid; the TUI hides it, so the browser must too.
        if (block.text === NO_RESPONSE_REQUESTED) break
        items.push(
          finish({ ...base, id, kind: 'assistant', text: clip(block.text) }),
        )
        break
      case 'reasoning':
        items.push(
          finish({
            ...base,
            id,
            kind: 'reasoning',
            text: clip(block.text),
            // Stamped on the message at reasoning content_block_stop —
            // the one authoritative thinking duration; the row says
            // `thought for Xs` remotely with it.
            ...(thinkingDurationMs(message) !== undefined
              ? { durationMs: thinkingDurationMs(message) }
              : {}),
          }),
        )
        break
      case 'redacted_reasoning':
        items.push(
          finish({
            ...base,
            id,
            kind: 'reasoning',
            text: '[redacted]',
            ...(thinkingDurationMs(message) !== undefined
              ? { durationMs: thinkingDurationMs(message) }
              : {}),
          }),
        )
        break
      case 'tool_use':
      case 'server_tool_use':
        items.push(
          finish({
            ...base,
            id,
            kind: 'tool_use',
            toolName: block.name,
            toolUseId: block.id,
            toolInput: block.input,
          }),
        )
        break
      default:
        items.push(
          finish({ ...base, id, kind: 'assistant', text: `[${block.type}]` }),
        )
    }
  })
  return items
}

/**
 * Flattens the transcript to wire items (see file header for the rules).
 *
 * An item's id is `${message.uuid}:${blockIndex}` — `GET /image` resolves
 * against it, so changing the id scheme orphans image fetches silently.
 */
export function toWireItems(messages: readonly Message[]): WireItem[] {
  const items: WireItem[] = []

  for (const message of messages) {
    switch (message.type) {
      case 'user':
        items.push(...userBlockItems(message))
        break
      case 'assistant':
        items.push(...assistantBlockItems(message))
        break
      case 'progress': {
        // v2 carries tool progress as items (keyed by the message uuid so the
        // core's in-place replacement patches one item, not a remove+add pair).
        const data = message.data as Record<string, any> | undefined
        items.push(
          finish({
            id: `${message.uuid}:0`,
            kind: 'progress',
            timestamp: message.timestamp,
            progress: {
              toolUseId: message.toolUseID,
              data: data,
            },
          }),
        )
        break
      }
      case 'attachment': {
        // Queued commands carry the user's prompt text. Serialize it as a
        // user item so every client shows what the user typed.
        const att = message.attachment as Record<string, any>
        if (att.type === 'queued_command') {
          const prompt = att.prompt
          const text =
            typeof prompt === 'string'
              ? prompt
              : Array.isArray(prompt)
                ? prompt
                    .filter(
                      (b: any): b is { type: 'text'; text: string } =>
                        b.type === 'text',
                    )
                    .map((b: any) => b.text)
                    .join('\n')
                : ''
          if (text) {
            items.push(
              finish({
                id: `${message.uuid}:0`,
                kind: 'user',
                timestamp: message.timestamp,
                isMeta: att.isMeta === true ? true : undefined,
                text: clip(text),
              }),
            )
          }
          break
        }
        items.push(
          finish({
            id: `${message.uuid}:0`,
            kind: 'attachment',
            timestamp: message.timestamp,
            isMeta: true,
            attachment: attachmentPayload(att),
          }),
        )
        break
      }
      case 'system': {
        const subtype = (message as { subtype?: string }).subtype
        if (
          subtype === 'compact_boundary' ||
          subtype === 'microcompact_boundary'
        ) {
          // The terminal hides the boundary row; a remote transcript still
          // needs the seam, or a long session reads as one continuous
          // conversation that happens to forget things. No text: the
          // subtype is the payload, and renderers draw a divider.
          items.push(
            finish({
              id: `${message.uuid}:0`,
              kind: 'system',
              timestamp: message.timestamp,
              text: '',
              subtype,
              isMeta: true,
            }),
          )
          break
        }
        // A local_command row keeps its synthetic tags (the classic
        // dispatcher routes on the prefix to draw the output block), but a
        // command with no output (e.g. /clear) drops the row entirely
        // rather than show a literal empty tag in the browser.
        if (
          subtype === 'local_command' &&
          !stripAnsi(
            (message.content ?? '').replace(
              /<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>/g,
              '$1',
            ),
          ).trim()
        ) {
          break
        }
        items.push(
          finish({
            id: `${message.uuid}:0`,
            kind: 'system',
            timestamp: message.timestamp,
            text: clip(message.content ?? ''),
            subtype,
            level: message.level,
            isMeta: message.isMeta,
          }),
        )
        break
      }
      default:
        break
    }
  }

  return items
}

function isPrefix(prefix: readonly string[], full: readonly string[]): boolean {
  if (prefix.length > full.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false
  }
  return true
}

/**
 * Diffs two item lists (same append fast-path reasoning as v1: resending the
 * whole order on every streaming delta is the difference between a few
 * hundred bytes and tens of kilobytes on a long transcript).
 */
export function wireSnapshot(items: WireItem[]): {
  items: WireItem[]
  order: string[]
} {
  return { items, order: items.map(i => i.id) }
}

export function diffWireSnapshots(
  previous: { items: WireItem[]; order: string[] },
  next: { items: WireItem[]; order: string[] },
): WireTypes.WireTranscriptPatch | null {
  const previousById = new Map(previous.items.map(item => [item.id, item]))
  const nextById = new Map(next.items.map(item => [item.id, item]))

  const upsert = next.items.filter(item => {
    const before = previousById.get(item.id)
    return !before || before.rev !== item.rev
  })
  const remove = previous.order.filter(id => !nextById.has(id))

  const appended = isPrefix(previous.order, next.order)
  const orderChanged = !appended || next.order.length !== previous.order.length

  if (!upsert.length && !remove.length && !orderChanged) return null

  return {
    type: 'delta',
    upsert,
    remove,
    ...(appended
      ? next.order.length > previous.order.length
        ? { orderAppend: next.order.slice(previous.order.length) }
        : {}
      : { order: next.order }),
  }
}
