/**
 * The v1 attach-protocol transcript wire.
 *
 * The projection itself lives in `session/toWire.ts` (the canonical
 * `Message[]` -> wire-item serializer shared by the attached TUI, the webui,
 * and the subagent transcript views). This module keeps the v1 attach
 * protocol's wire types as aliases of the canonical shapes and adapts the
 * canonical items to the browser-facing v1 contract: progress rows are
 * dropped, compact seams are hidden, and local-command output is unwrapped
 * for plain-text rendering.
 *
 * A live transcript comes wholly through its socket. Never splice a disk
 * snapshot to a socket tail — queued writes, mutable assistant messages, DAG
 * branches and UI reordering make the merge lossy.
 */
import type { Message } from '../../types/message.js'
import type {
  WireItem,
  WireItemKind,
  WireTaskNotification,
  WireTranscriptPatch,
  WireTranscriptSnapshot,
} from '../../session/wire.js'
import {
  clip,
  finish,
  parseTaskNotification,
  stripSyntheticTags,
  toWireItems,
} from '../../session/toWire.js'

export { parseTaskNotification }

export type WebTranscriptItemKind = WireItemKind
/** The structured body of a `<task-notification>` block, parsed server-side. */
export type WebTaskNotification = WireTaskNotification
export type WebTranscriptItem = WireItem
export type WebTranscriptSnapshot = WireTranscriptSnapshot
export type TranscriptPatch = WireTranscriptPatch

/** Adapt one canonical item to the v1 attach-protocol contract. */
function legacyItem(item: WireItem): WebTranscriptItem | undefined {
  switch (item.kind) {
    case 'progress':
      // Ephemeral and replaced in place many times per second; the v1
      // browser shows activity from session state instead.
      return undefined
    case 'system': {
      if (
        item.subtype === 'compact_boundary' ||
        item.subtype === 'microcompact_boundary' ||
        item.subtype === 'session_handover'
      ) {
        return undefined
      }
      if (item.subtype === 'local_command') {
        const text = clip(stripSyntheticTags(item.text ?? ''))
        if (!text) return undefined
        const { rev: _rev, ...rest } = item
        return finish({ ...rest, text })
      }
      return item
    }
    default:
      return item
  }
}

/**
 * Flattens the transcript into a v1 wire snapshot.
 *
 * An item's id is `${message.uuid}:${blockIndex}` — `GET /image` resolves
 * against it, so changing the id scheme orphans image fetches silently.
 */
export function toWireSnapshot(
  messages: readonly Message[],
): WebTranscriptSnapshot {
  const items: WebTranscriptItem[] = []
  for (const item of toWireItems(messages, { includeProgress: false })) {
    const adapted = legacyItem(item)
    if (adapted) items.push(adapted)
  }
  return { items, order: items.map(item => item.id) }
}

function isPrefix(prefix: readonly string[], full: readonly string[]): boolean {
  if (prefix.length > full.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false
  }
  return true
}

/**
 * Diffs two snapshots. The append case is expressed as `orderAppend`, because
 * resending the whole order on every streaming delta is the difference between
 * a few hundred bytes and tens of kilobytes on a long transcript.
 */
export function diffSnapshots(
  previous: WebTranscriptSnapshot,
  next: WebTranscriptSnapshot,
): TranscriptPatch | null {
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
