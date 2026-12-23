import type { WebTranscriptItem } from '../protocol/transcriptWire.js'
import type { WebImageRef } from './images.js'

export type ToolGroup = {
  kind: 'tool_group'
  messageId: string
  toolName: string
  items: Array<{ item: WebTranscriptItem; result?: WebTranscriptItem }>
}

export type RowEntry =
  | { kind: 'row'; item: WebTranscriptItem; result?: WebTranscriptItem }
  | ToolGroup

export function buildTranscriptEntries(
  items: Map<string, WebTranscriptItem>,
  order: string[],
): RowEntry[] {
  const list = order
    .map(id => items.get(id))
    .filter((item): item is WebTranscriptItem => Boolean(item))

  // Pair each result with its tool_use so a card owns its output.
  const resultsByToolUse = new Map<string, WebTranscriptItem>()
  for (const item of list) {
    if (item.kind === 'tool_result' && item.toolUseId) {
      resultsByToolUse.set(item.toolUseId, item)
    }
  }

  const entries: RowEntry[] = []
  let i = 0
  while (i < list.length) {
    const item = list[i]!
    if (
      item.kind === 'tool_use' &&
      item.toolName === 'Agent' &&
      item.messageId
    ) {
      const groupItems: Array<{
        item: WebTranscriptItem
        result?: WebTranscriptItem
      }> = []
      const messageId = item.messageId
      while (
        i < list.length &&
        list[i]!.kind === 'tool_use' &&
        list[i]!.toolName === 'Agent' &&
        list[i]!.messageId === messageId
      ) {
        const cur = list[i]!
        groupItems.push({
          item: cur,
          result: cur.toolUseId
            ? resultsByToolUse.get(cur.toolUseId)
            : undefined,
        })
        i++
      }
      if (groupItems.length > 1) {
        entries.push({
          kind: 'tool_group',
          messageId,
          toolName: 'Agent',
          items: groupItems,
        })
      } else {
        entries.push({
          kind: 'row',
          item: groupItems[0]!.item,
          result: groupItems[0]!.result,
        })
      }
    } else {
      entries.push({
        kind: 'row',
        item,
        result:
          item.kind === 'tool_use' && item.toolUseId
            ? resultsByToolUse.get(item.toolUseId)
            : undefined,
      })
      i++
    }
  }
  return entries
}

export type AgentGroupSummary = {
  running: number
  completed: number
  errored: number
  total: number
  header: string
  status: 'running' | 'error' | 'done'
}

export function summarizeAgentGroup(
  group: ToolGroup,
  inProgressToolUseIds?: string[],
): AgentGroupSummary {
  const running = group.items.filter(
    ({ item }) =>
      item.toolUseId && inProgressToolUseIds?.includes(item.toolUseId),
  ).length
  const completed = group.items.filter(({ result }) => result).length
  const errored = group.items.filter(({ result }) => result?.isError).length
  const total = group.items.length

  let header: string
  if (running > 0) {
    header = `Running ${total} agent${total > 1 ? 's' : ''}…`
  } else if (errored > 0) {
    header = `${total} agent${total > 1 ? 's' : ''} finished (${errored} error${errored > 1 ? 's' : ''})`
  } else if (completed === total) {
    header = `${total} agent${total > 1 ? 's' : ''} finished`
  } else {
    header = `${total} agent${total > 1 ? 's' : ''}`
  }

  const status: AgentGroupSummary['status'] =
    running > 0 ? 'running' : errored > 0 ? 'error' : 'done'

  return { running, completed, errored, total, header, status }
}

export type OpenImage = {
  label: string
  state: 'loading' | 'ready' | 'failed'
  /**
   * A data URL, which the page's CSP allows through `img-src 'self' data:`.
   * A blob URL is refused by that directive, and building one would need a
   * `fetch` that `connect-src` refuses in turn.
   */
  url?: string
  error?: string
}

export function buildImageDataUrl(image: {
  mediaType: string
  data: string
}): string {
  return `data:${image.mediaType};base64,${image.data}`
}

export function getImageFetchErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function resolveTranscriptImage(
  ref: WebImageRef,
  onFetchImage: (
    itemId: string,
  ) => Promise<{ mediaType: string; data: string }>,
): Promise<OpenImage> {
  try {
    const image = await onFetchImage(ref.id)
    return {
      label: ref.label,
      state: 'ready',
      url: buildImageDataUrl(image),
    }
  } catch (err) {
    return {
      label: ref.label,
      state: 'failed',
      error: getImageFetchErrorMessage(err),
    }
  }
}
