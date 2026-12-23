import type { ContextData } from '../../../utils/analyzeContext.js'
import { generateContextSuggestions } from '../../../utils/contextSuggestions.js'
import {
  getSourceDisplayName,
  type SettingSource,
} from '../../../utils/settings/constants.js'

export const RESERVED_CONTEXT_CATEGORY_NAME = 'Autocompact buffer'

const SOURCE_DISPLAY_ORDER = ['Project', 'User', 'Plugin', 'Built-in']

/** Group items by source type for display, sorted by tokens descending within each group */
export function groupContextItemsBySource<
  T extends { source: SettingSource | 'plugin' | 'built-in'; tokens: number },
>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = getSourceDisplayName(item.source)
    const existing = groups.get(key) || []
    existing.push(item)
    groups.set(key, existing)
  }
  for (const [key, group] of groups.entries()) {
    groups.set(
      key,
      group.sort((a, b) => b.tokens - a.tokens),
    )
  }
  const orderedGroups = new Map<string, T[]>()
  for (const source of SOURCE_DISPLAY_ORDER) {
    const group = groups.get(source)
    if (group) {
      orderedGroups.set(source, group)
    }
  }
  return orderedGroups
}

/**
 * Group MCP tools by server name. Tools within each group stay in their
 * original order (alphabetical from the tool registry). Servers are ordered
 * by total token usage, descending.
 */
export function groupContextItemsByServer<
  T extends { serverName: string; tokens: number },
>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const existing = groups.get(item.serverName) || []
    existing.push(item)
    groups.set(item.serverName, existing)
  }
  const sorted = Array.from(groups.entries()).sort(
    (a, b) =>
      b[1].reduce((s, t) => s + t.tokens, 0) -
      a[1].reduce((s, t) => s + t.tokens, 0),
  )
  return new Map(sorted)
}

/**
 * Strip the `mcp__<server>__` prefix from a tool name. The server-prefixed
 * form (`mcp__<server>`) is shown in the group header so users can copy it
 * for permission config; listing the full prefix on every tool would be
 * redundant.
 */
export function stripMcpToolPrefix(
  toolName: string,
  serverName: string,
): string {
  const prefix = `mcp__${serverName}__`
  return toolName.startsWith(prefix) ? toolName.slice(prefix.length) : toolName
}

export function getContextSuggestions(data: ContextData) {
  return generateContextSuggestions(data)
}
