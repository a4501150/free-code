import type { SessionView } from '../../session/wireViewStore.js'
import type { WireItem } from '../../session/wire.js'
import { findToolByName, type Tools } from '../../Tool.js'
import {
  getToolUseIdsFromCollapsedGroup,
  hasAnyToolInProgress,
} from '../../utils/collapseReadSearch.js'
import {
  isInjectedContextText,
  normalizeMessages,
} from '../../utils/messages.js'
import { bridgeTranscript, type BridgedTranscript } from './transcriptBridge.js'

export type RowBlockLike = {
  type: string
  id?: string
  tool_use_id?: string
  text?: string
  name?: string
}

export function buildTranscriptSnapshot(view: SessionView): {
  items: WireItem[]
  order: string[]
} {
  return {
    items: view.order
      .map(id => view.items.get(id))
      .filter((item): item is WireItem => Boolean(item)),
    order: view.order,
  }
}

export function buildDraftTools(
  streamDraft: SessionView['streamDraft'],
): NonNullable<NonNullable<SessionView['streamDraft']>['tools']> {
  return (streamDraft?.tools ?? []).map(tool => ({ ...tool }))
}

export function buildTranscriptBridge({
  snapshot,
  showInjectedContext,
  tools,
  draftTools,
  verbose,
}: {
  snapshot: { items: WireItem[]; order: string[] }
  showInjectedContext: boolean
  tools: Tools
  draftTools: ReturnType<typeof buildDraftTools>
  verbose: boolean
}): BridgedTranscript {
  return bridgeTranscript(
    snapshot,
    showInjectedContext,
    tools,
    draftTools,
    verbose,
  )
}

export function buildToolCallNames(
  items: readonly WireItem[],
): Map<string, string> {
  const map = new Map<string, string>()
  for (const item of items) {
    if (item.kind === 'tool_use' && item.toolUseId) {
      map.set(item.toolUseId, item.toolName ?? 'tool')
    }
  }
  return map
}

export function buildToolNamesByUseId(
  items: readonly WireItem[],
): Map<string, string> {
  const map = new Map<string, string>()
  for (const item of items) {
    if (item.kind === 'tool_use' && item.toolUseId) {
      map.set(item.toolUseId, item.toolName ?? 'tool')
    }
  }
  return map
}

export function buildItemById(
  items: readonly WireItem[],
): Map<string, WireItem> {
  const map = new Map<string, WireItem>()
  for (const item of items) map.set(item.id, item)
  return map
}

export function getRowContentBlocks(row: unknown): RowBlockLike[] {
  const content = (row as { message?: { content?: unknown } }).message?.content
  return Array.isArray(content) ? (content as RowBlockLike[]) : []
}

export function getRowBlock(row: unknown): RowBlockLike | undefined {
  return getRowContentBlocks(row)[0]
}

export function findUnknownToolCall(
  blocks: Array<{ type: string; name?: string; id?: string }>,
  tools: Tools,
): { type: 'tool_use'; id: string; name: string } | undefined {
  return blocks.find(
    block =>
      block.type === 'tool_use' && !findToolByName(tools, block.name ?? ''),
  ) as { type: 'tool_use'; id: string; name: string } | undefined
}

export function findOrphanToolResult(
  blocks: Array<{ type: string; tool_use_id?: string }>,
  lookups: BridgedTranscript['lookups'],
): { type: 'tool_result'; tool_use_id: string } | undefined {
  return blocks.find(
    block =>
      block.type === 'tool_result' &&
      !lookups.toolUseByToolUseID.get(block.tool_use_id ?? ''),
  ) as { type: 'tool_result'; tool_use_id: string } | undefined
}

export function isFoldRow(row: unknown): boolean {
  const type = (row as { type?: string }).type
  return type === 'collapsed_read_search' || type === 'grouped_tool_use'
}

export function shouldAnimateRow({
  canAnimate,
  isFold,
  row,
  rowBlock,
  inProgress,
}: {
  canAnimate: boolean
  isFold: boolean
  row: unknown
  rowBlock: RowBlockLike | undefined
  inProgress: Set<string>
}): boolean {
  return (
    canAnimate &&
    (isFold
      ? hasAnyToolInProgress(row as never, inProgress)
      : rowBlock?.type === 'tool_use' &&
        rowBlock.id !== undefined &&
        inProgress.has(rowBlock.id))
  )
}

export function getRowKey(
  row: unknown,
  rowBlock: RowBlockLike | undefined,
): string {
  return (
    (rowBlock?.type === 'tool_use'
      ? rowBlock.id
      : rowBlock?.type === 'tool_result'
        ? rowBlock.tool_use_id
        : undefined) ?? (row as { uuid: string }).uuid
  )
}

export function isRowClickable({
  row,
  rowBlock,
  isFold,
  showInjectedContext,
}: {
  row: unknown
  rowBlock: RowBlockLike | undefined
  isFold: boolean
  showInjectedContext: boolean
}): boolean {
  return (
    isFold ||
    (rowBlock?.type === 'reasoning' && Boolean(rowBlock.text)) ||
    (showInjectedContext &&
      rowBlock?.type === 'text' &&
      isInjectedContextText(row as never))
  )
}

export function rowHasMargin(row: unknown): boolean {
  const blocks = getRowContentBlocks(row)
  return !(Array.isArray(blocks) && blocks[0]?.type === 'tool_result')
}

export function isActiveCollapsedGroup({
  row,
  inProgress,
  state,
  lookups,
}: {
  row: unknown
  inProgress: Set<string>
  state: string
  lookups: BridgedTranscript['lookups']
}): boolean {
  return (
    (row as { type?: string }).type === 'collapsed_read_search' &&
    (hasAnyToolInProgress(row as never, inProgress) ||
      (state !== 'idle' &&
        getToolUseIdsFromCollapsedGroup(row as never).some(
          id => !lookups.resolvedToolUseIDs.has(id),
        )))
  )
}

export function isSkippedProgressItem(item: WireItem): boolean {
  const dataType = (item.progress?.data as { type?: string } | undefined)?.type
  return dataType === 'bash_progress' || dataType === 'powershell_progress'
}

export function getRowLength(row: unknown): number {
  const content = (row as { message?: { content?: unknown[] } }).message
    ?.content
  return content?.length ?? 0
}
