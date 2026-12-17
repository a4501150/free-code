import type { Command } from '../../../commands.js'
import { getCommandName } from '../../../types/command.js'
import type {
  InlineGhostText,
  PromptInputMode,
} from '../../../types/textInputTypes.js'
import {
  generateProgressiveArgumentHint,
  parseArguments,
} from '../../../utils/argumentSubstitution.js'
import { isPathLikeToken } from '../../../utils/suggestions/directoryCompletion.js'
import {
  findMidInputSlashCommand,
  generateCommandSuggestions,
  getBestCommandMatch,
  isCommandInput,
} from '../../../utils/suggestions/commandSuggestions.js'
import type { ShellHistoryMatch } from '../../../utils/suggestions/shellHistoryCompletion.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import type { ServerResource } from '../../../services/mcp/types.js'
import {
  getModeFromInput,
  getValueFromInput,
} from '../../PromptInput/inputModes.js'
import type {
  TypeaheadDataSources,
  TypeaheadSessionTitleMatch,
} from './dataSources.js'
import type { SuggestionItem, SuggestionType } from './types.js'
import { extractCompletionToken, extractSearchToken } from './helpers.js'

export const HAS_AT_SYMBOL_RE =
  /(^|\s)@([\p{L}\p{N}\p{M}_\-./\\()[\]~:]*|"[^"]*"?)$/u
export const HASH_CHANNEL_RE = /(^|\s)#([a-z0-9][a-z0-9_-]*)$/
export const DM_MEMBER_RE = /(^|\s)@[\w-]*$/
export const DM_AT_RE = /(^|\s)@([\w-]*)$/

export function isPathMetadata(
  metadata: unknown,
): metadata is { type: 'directory' | 'file' } {
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    'type' in metadata &&
    (metadata.type === 'directory' || metadata.type === 'file')
  )
}

export function getPreservedSelection(
  prevSuggestions: SuggestionItem[],
  prevSelection: number,
  newSuggestions: SuggestionItem[],
): number {
  if (newSuggestions.length === 0) {
    return -1
  }

  if (prevSelection < 0) {
    return 0
  }

  const prevSelectedItem = prevSuggestions[prevSelection]
  if (!prevSelectedItem) {
    return 0
  }

  const newIndex = newSuggestions.findIndex(
    item => item.id === prevSelectedItem.id,
  )

  return newIndex >= 0 ? newIndex : 0
}

export function buildResumeInputFromSuggestion(
  suggestion: SuggestionItem,
): string {
  const metadata = suggestion.metadata as { sessionId: string } | undefined
  return metadata?.sessionId
    ? `/resume ${metadata.sessionId}`
    : `/resume ${suggestion.displayText}`
}

export function applyTriggerSuggestion(
  suggestion: SuggestionItem,
  input: string,
  cursorOffset: number,
  triggerRe: RegExp,
  onInputChange: (value: string) => void,
  setCursorOffset: (offset: number) => void,
): void {
  const m = input.slice(0, cursorOffset).match(triggerRe)
  if (!m || m.index === undefined) return
  const prefixStart = m.index + (m[1]?.length ?? 0)
  const before = input.slice(0, prefixStart)
  const newInput =
    before + suggestion.displayText + ' ' + input.slice(cursorOffset)
  onInputChange(newInput)
  setCursorOffset(before.length + suggestion.displayText.length + 1)
}

export function extractCommandNameAndArgs(value: string): {
  commandName: string
  args: string
} | null {
  if (isCommandInput(value)) {
    const spaceIndex = value.indexOf(' ')
    if (spaceIndex === -1)
      return {
        commandName: value.slice(1),
        args: '',
      }
    return {
      commandName: value.slice(1, spaceIndex),
      args: value.slice(spaceIndex + 1),
    }
  }
  return null
}

export function hasCommandWithArguments(
  isAtEndWithWhitespace: boolean,
  value: string,
) {
  // If value.endsWith(' ') but the user is not at the end, then the user has
  // potentially gone back to the command in an effort to edit the command name
  // (but preserve the arguments).
  return !isAtEndWithWhitespace && value.includes(' ') && !value.endsWith(' ')
}

/**
 * The prompt-mode mid-input slash-command ghost text, computed purely from
 * the input. Hosts merge this with the store's bash-mode ghost text to get
 * the effective ghost text to render (mirrors the engine's internal merge).
 */
export function computeSyncPromptGhostText(
  input: string,
  cursorOffset: number,
  mode: PromptInputMode,
  commands: Command[],
  suppressSuggestions?: boolean,
): InlineGhostText | undefined {
  if (mode !== 'prompt' || suppressSuggestions) return undefined
  const midInputCommand = findMidInputSlashCommand(input, cursorOffset)
  if (!midInputCommand) return undefined
  const match = getBestCommandMatch(midInputCommand.partialCommand, commands)
  if (!match) return undefined
  return {
    text: match.suffix,
    fullCommand: match.fullCommand,
    insertPosition:
      midInputCommand.startPos + 1 + midInputCommand.partialCommand.length,
  }
}

export function buildPromptGhostTextApplication({
  input,
  cursorOffset,
  ghostText,
}: {
  input: string
  cursorOffset: number
  ghostText: InlineGhostText
}): { newInput: string; cursorOffset: number } | null {
  const midInputCommand = findMidInputSlashCommand(input, cursorOffset)
  if (!midInputCommand) return null
  const before = input.slice(0, midInputCommand.startPos)
  const after = input.slice(
    midInputCommand.startPos + midInputCommand.token.length,
  )
  const newInput = before + '/' + ghostText.fullCommand + ' ' + after
  const newCursorOffset =
    midInputCommand.startPos + 1 + ghostText.fullCommand.length + 1
  return { newInput, cursorOffset: newCursorOffset }
}

export function getAllCommandsMaxWidth(
  commands: Command[],
): number | undefined {
  const visibleCommands = commands.filter(cmd => !cmd.isHidden)
  if (visibleCommands.length === 0) return undefined
  const maxLen = Math.max(
    ...visibleCommands.map(cmd => getCommandName(cmd).length),
  )
  return maxLen + 6 // +1 for "/" prefix, +5 for padding
}

export function getEffectiveGhostText({
  suppressSuggestions,
  mode,
  syncPromptGhostText,
  inlineGhostText,
}: {
  suppressSuggestions: boolean
  mode: PromptInputMode
  syncPromptGhostText: InlineGhostText | undefined
  inlineGhostText: InlineGhostText | undefined
}): InlineGhostText | undefined {
  return suppressSuggestions
    ? undefined
    : mode === 'prompt'
      ? syncPromptGhostText
      : inlineGhostText
}

export function buildDirectMessageSuggestions(
  members: Array<{ name: string; status?: string }>,
  partialName: string,
): SuggestionItem[] {
  const suggestions: SuggestionItem[] = []
  for (const { name, status } of members) {
    if (!name.toLowerCase().startsWith(partialName)) continue
    suggestions.push({
      id: `dm-${name}`,
      displayText: `@${name}`,
      description: status ? `send message · ${status}` : 'send message',
    })
  }
  return suggestions
}

export function buildSessionTitleSuggestions(
  matches: TypeaheadSessionTitleMatch[],
): SuggestionItem[] {
  return matches.map(m => ({
    id: `resume-title-${m.sessionId}`,
    displayText: m.customTitle!,
    description: m.metadataLine,
    metadata: { sessionId: m.sessionId },
  }))
}

export type CommandInputEvaluation =
  | { kind: 'argument-hint'; commandArgumentHint: string | undefined }
  | {
      kind: 'suggestions'
      commandArgumentHint: string | undefined
      commandItems: SuggestionItem[]
    }

export function evaluateCommandInput(
  value: string,
  commands: Command[],
): CommandInputEvaluation {
  let commandArgumentHint: string | undefined = undefined
  if (value.length > 1) {
    const spaceIndex = value.indexOf(' ')
    const commandName =
      spaceIndex === -1 ? value.slice(1) : value.slice(1, spaceIndex)

    // Check if there are real arguments (non-whitespace after the command)
    const hasRealArguments =
      spaceIndex !== -1 && value.slice(spaceIndex + 1).trim().length > 0

    // Check if input is exactly "command + single space" (ready for arguments)
    const hasExactlyOneTrailingSpace =
      spaceIndex !== -1 && value.length === spaceIndex + 1

    // If input has a space after the command, don't show suggestions
    // This prevents Enter from selecting a different command after Tab completion
    if (spaceIndex !== -1) {
      const exactMatch = commands.find(
        cmd => getCommandName(cmd) === commandName,
      )
      if (exactMatch || hasRealArguments) {
        // Priority 1: Static argumentHint (only on first trailing space for backwards compat)
        if (exactMatch?.argumentHint && hasExactlyOneTrailingSpace) {
          commandArgumentHint = exactMatch.argumentHint
        }
        // Priority 2: Progressive hint from argNames (show when trailing space)
        else if (
          exactMatch?.type === 'prompt' &&
          exactMatch.argNames?.length &&
          value.endsWith(' ')
        ) {
          const argsText = value.slice(spaceIndex + 1)
          const typedArgs = parseArguments(argsText)
          commandArgumentHint = generateProgressiveArgumentHint(
            exactMatch.argNames,
            typedArgs,
          )
        }
        return { kind: 'argument-hint', commandArgumentHint }
      }
    }
  }

  const commandItems = generateCommandSuggestions(value, commands)
  return {
    kind: 'suggestions',
    commandArgumentHint,
    commandItems,
  }
}

export function buildShellHistoryGhostText(
  historyMatch: ShellHistoryMatch,
  value: string,
): InlineGhostText {
  return {
    text: historyMatch.suffix,
    fullCommand: historyMatch.fullCommand,
    insertPosition: value.length,
  }
}

export function getHashChannelToken(
  value: string,
  cursorOffset: number,
): string | null {
  const hashMatch = value.substring(0, cursorOffset).match(HASH_CHANNEL_RE)
  return hashMatch ? hashMatch[2]! : null
}

export function getDirectMessagePartialName(
  value: string,
  cursorOffset: number,
): string | null {
  const atMatch = value.substring(0, cursorOffset).match(DM_AT_RE)
  return atMatch ? (atMatch[2] ?? '').toLowerCase() : null
}

export function hasAtSymbol(value: string, cursorOffset: number): boolean {
  return !!value.substring(0, cursorOffset).match(HAS_AT_SYMBOL_RE)
}

export function isAtEndWithWhitespace(
  value: string,
  cursorOffset: number,
): boolean {
  return (
    cursorOffset === value.length &&
    cursorOffset > 0 &&
    value.length > 0 &&
    value[cursorOffset - 1] === ' '
  )
}

export function isAgentDirectMessageSuggestion(
  suggestion: SuggestionItem | undefined,
): boolean {
  return !!suggestion?.id?.startsWith('dm-')
}

export function getTabSelection(
  suggestions: SuggestionItem[],
  selectedSuggestion: number,
): { index: number; suggestion: SuggestionItem | undefined } {
  const index = selectedSuggestion === -1 ? 0 : selectedSuggestion
  return { index, suggestion: suggestions[index] }
}

export function getPreviousSuggestionIndex(
  selectedSuggestion: number,
  count: number,
): number {
  return selectedSuggestion <= 0 ? count - 1 : selectedSuggestion - 1
}

export function getNextSuggestionIndex(
  selectedSuggestion: number,
  count: number,
): number {
  return selectedSuggestion >= count - 1 ? 0 : selectedSuggestion + 1
}

export function getPathCompletionSearchToken(
  value: string,
  cursorOffset: number,
):
  | { kind: 'path'; searchToken: string }
  | { kind: 'search'; searchToken: string }
  | null {
  const completionToken = extractCompletionToken(value, cursorOffset, true)
  if (!completionToken || !completionToken.token.startsWith('@')) return null
  const searchToken = extractSearchToken(completionToken)
  return isPathLikeToken(searchToken)
    ? { kind: 'path', searchToken }
    : { kind: 'search', searchToken }
}

export function hasMidInputSlashCommandMatch(
  value: string,
  cursorOffset: number,
  commands: Command[],
): boolean {
  const midInputCommand = findMidInputSlashCommand(value, cursorOffset)
  if (!midInputCommand) return false
  return !!getBestCommandMatch(midInputCommand.partialCommand, commands)
}

export function resolvePromptSuggestionAcceptance(text: string): {
  mode: PromptInputMode
  strippedInput: string
} {
  const mode = getModeFromInput(text)
  return {
    mode,
    strippedInput: mode !== 'prompt' ? getValueFromInput(text) : text,
  }
}

// ─── Data-source orchestration ──────────────────────────────────────────────

let currentShellCompletionAbortController: AbortController | null = null

/**
 * The fetcher arrives through the data-source seam — spawning the shell is
 * the host's idea of this lookup, not the engine's.
 */
export async function generateBashSuggestions(
  getShellCompletions: TypeaheadDataSources['getShellCompletions'],
  input: string,
  cursorOffset: number,
): Promise<SuggestionItem[]> {
  try {
    if (currentShellCompletionAbortController) {
      currentShellCompletionAbortController.abort()
    }

    currentShellCompletionAbortController = new AbortController()
    const suggestions = await getShellCompletions(
      input,
      cursorOffset,
      currentShellCompletionAbortController.signal,
    )

    return suggestions
  } catch {
    // Silent failure - don't break UX
    return []
  }
}

export function searchUnifiedSuggestions(
  dataSources: TypeaheadDataSources,
  searchToken: string,
  mcpResources: Record<string, ServerResource[]>,
  agents: AgentDefinition[],
  isAtSymbol: boolean,
): Promise<SuggestionItem[]> {
  return dataSources.searchUnifiedSuggestions(
    searchToken,
    mcpResources,
    agents,
    isAtSymbol,
  )
}

export function getSlackChannelSuggestions(
  dataSources: TypeaheadDataSources,
  partial: string,
): Promise<SuggestionItem[]> {
  return dataSources.getSlackChannelSuggestions(partial)
}

export function getShellHistoryCompletion(
  dataSources: TypeaheadDataSources,
  value: string,
): Promise<ShellHistoryMatch | null> {
  return dataSources.getShellHistoryCompletion(value)
}

export function getAgentDirectMessages(
  dataSources: TypeaheadDataSources,
): Array<{ name: string; status?: string }> {
  return dataSources.getAgentDirectMessages()
}

export function searchSessionTitleSuggestions(
  dataSources: TypeaheadDataSources,
  args: string,
): Promise<SuggestionItem[]> {
  return dataSources
    .searchSessionTitleSuggestions(args)
    .then(buildSessionTitleSuggestions)
}

export function getDirectoryCompletions(
  dataSources: TypeaheadDataSources,
  partialPath: string,
): Promise<SuggestionItem[]> {
  return dataSources.getDirectoryCompletions(partialPath)
}

export function getPathCompletions(
  dataSources: TypeaheadDataSources,
  partialPath: string,
): Promise<SuggestionItem[]> {
  return dataSources.getPathCompletions(partialPath, { maxResults: 10 })
}

export function getSuggestionTypeForItems(
  items: SuggestionItem[],
  nonEmptyType: SuggestionType,
): SuggestionType {
  return items.length > 0 ? nonEmptyType : 'none'
}
