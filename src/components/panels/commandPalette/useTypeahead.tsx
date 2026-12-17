import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

import { useDebounceCallback } from 'usehooks-ts'
import { type Command } from '../../../commands.js'
import {
  useIsModalOverlayActive,
  useRegisterOverlay,
} from '../../../context/overlayContext.js'
import { KeyboardEvent } from '../../../ink/events/keyboard-event.js'
import {
  useOptionalKeybindingContext,
  useRegisterKeybindingContext,
} from '../../../keybindings/KeybindingContext.js'
import { useKeybindings } from '../../../keybindings/useKeybinding.js'
import { useShortcutDisplay } from '../../../keybindings/useShortcutDisplay.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import type {
  InlineGhostText,
  PromptInputMode,
} from '../../../types/textInputTypes.js'
import {
  generateProgressiveArgumentHint,
  parseArguments,
} from '../../../utils/argumentSubstitution.js'
import type { ShellCompletionType } from '../../../utils/bash/shellCompletion.js'
import { applyCommandSuggestion } from '../../../utils/suggestions/commandSuggestions.js'
import {
  applyFileSuggestion,
  findLongestCommonPrefix,
} from '../../../hooks/fileSuggestions.js'
import {
  applyDirectorySuggestion,
  applyShellSuggestion,
  extractCompletionToken,
  extractSearchToken,
  formatReplacementValue,
} from './helpers.js'
import type { SuggestionItem, SuggestionType } from './types.js'
import { isCommandInput } from '../../../utils/suggestions/commandSuggestions.js'
import type { TypeaheadDataSources } from './dataSources.js'
import type {
  CommandPaletteState,
  CommandPaletteStore,
} from './paletteStore.js'
import {
  applyTriggerSuggestion,
  buildDirectMessageSuggestions,
  buildPromptGhostTextApplication,
  buildResumeInputFromSuggestion,
  buildShellHistoryGhostText,
  computeSyncPromptGhostText,
  DM_MEMBER_RE,
  evaluateCommandInput,
  extractCommandNameAndArgs,
  generateBashSuggestions,
  getAgentDirectMessages,
  getAllCommandsMaxWidth,
  getDirectoryCompletions,
  getDirectMessagePartialName,
  getEffectiveGhostText,
  getHashChannelToken,
  getNextSuggestionIndex,
  getPathCompletionSearchToken,
  getPathCompletions,
  getPreservedSelection,
  getPreviousSuggestionIndex,
  getShellHistoryCompletion,
  getSlackChannelSuggestions,
  getSuggestionTypeForItems,
  getTabSelection,
  hasAtSymbol,
  hasCommandWithArguments,
  hasMidInputSlashCommandMatch,
  HASH_CHANNEL_RE,
  isAgentDirectMessageSuggestion,
  isAtEndWithWhitespace,
  isPathMetadata,
  resolvePromptSuggestionAcceptance,
  searchSessionTitleSuggestions,
  searchUnifiedSuggestions,
} from './typeaheadModel.js'

export { computeSyncPromptGhostText } from './typeaheadModel.js'

type Props = {
  onInputChange: (value: string) => void
  onSubmit: (value: string, isSubmittingSlashCommand?: boolean) => void
  setCursorOffset: (offset: number) => void
  input: string
  cursorOffset: number
  commands: Command[]
  mode: PromptInputMode
  agents: AgentDefinition[]
  /** Palette-owned suggestion state; the host reads the same store. */
  store: CommandPaletteStore
  suppressSuggestions?: boolean
  markAccepted: () => void
  onModeChange?: (mode: PromptInputMode) => void
  /** Every non-prop read the palette makes — see panels/commandPalette/dataSources.ts. */
  dataSources: TypeaheadDataSources
}

type UseTypeaheadResult = {
  suggestionsState: CommandPaletteState
  maxColumnWidth?: number
  handleKeyDown: (e: KeyboardEvent) => void
}

export function useTypeahead({
  commands,
  onInputChange,
  onSubmit,
  setCursorOffset,
  input,
  cursorOffset,
  mode,
  agents,
  store,
  suppressSuggestions = false,
  markAccepted,
  onModeChange,
  dataSources,
}: Props): UseTypeaheadResult {
  // Palette state from the store — same-commit fan-out to every subscriber
  // (this engine, the CommandPalette wrapper, and the host's render reads).
  const suggestionsState = useSyncExternalStore(store.subscribe, store.getState)
  const { suggestions, selectedSuggestion } = suggestionsState
  const thinkingToggleShortcut = useShortcutDisplay(
    'chat:thinkingToggle',
    'Chat',
  )
  const [suggestionType, setSuggestionType] = useState<SuggestionType>('none')

  // Compute max column width from ALL commands once (not filtered results)
  // This prevents layout shift when filtering
  const allCommandsMaxWidth = useMemo(
    () => getAllCommandsMaxWidth(commands),
    [commands],
  )

  const [maxColumnWidth, setMaxColumnWidth] = useState<number | undefined>(
    undefined,
  )
  const mcpResources = dataSources.mcpResources
  const promptSuggestion = dataSources.promptSuggestion
  // Call-time access to the data sources' imperative methods. Never in dep
  // arrays, so callback identity stays stable; reads are always current.
  const dataSourcesRef = useRef(dataSources)
  dataSourcesRef.current = dataSources
  // PromptInput hides suggestion ghost text in agent view — mirror that
  // gate here so Tab/rightArrow can't accept what isn't displayed.
  const isViewingAgent = dataSources.isViewingAgentTask

  const keybindingContext = useOptionalKeybindingContext()

  // Inline ghost text (bash history completion - async) lives in the
  // palette store; the raw value is only meaningful in bash mode.
  const inlineGhostText = suggestionsState.inlineGhostText

  // Synchronous ghost text for prompt mode mid-input slash commands.
  // Computed during render via useMemo to eliminate the one-frame flicker
  // that occurs when using useState + useEffect (effect runs after render).
  // Exported as computeSyncPromptGhostText so hosts can render the merged
  // ghost text (prompt sync ghost vs the store's bash ghost) themselves.
  const syncPromptGhostText = useMemo(
    (): InlineGhostText | undefined =>
      computeSyncPromptGhostText(
        input,
        cursorOffset,
        mode,
        commands,
        suppressSuggestions,
      ),
    [input, cursorOffset, mode, commands, suppressSuggestions],
  )

  const effectiveGhostText = getEffectiveGhostText({
    suppressSuggestions,
    mode,
    syncPromptGhostText,
    inlineGhostText,
  })

  // Use a ref for cursorOffset to avoid re-triggering suggestions on cursor movement alone
  // We only want to re-fetch suggestions when the actual search token changes
  const cursorOffsetRef = useRef(cursorOffset)
  cursorOffsetRef.current = cursorOffset

  // Track the latest search token to discard stale results from slow async operations
  const latestSearchTokenRef = useRef<string | null>(null)
  // Track previous input to detect actual text changes vs. callback recreations
  const prevInputRef = useRef('')
  // Track the latest path token to discard stale results from path completion
  const latestPathTokenRef = useRef('')
  // Track the latest bash input to discard stale results from history completion
  const latestBashInputRef = useRef('')
  // Track the latest slack channel token to discard stale results from MCP
  const latestSlackTokenRef = useRef('')
  // Track suggestions via ref to avoid updateSuggestions being recreated on selection changes
  const suggestionsRef = useRef(suggestions)
  suggestionsRef.current = suggestions
  // Track the input value when suggestions were manually dismissed to prevent re-triggering
  const dismissedForInputRef = useRef<string | null>(null)

  const clearSuggestions = useCallback(() => {
    store.setState(prev => ({
      ...prev,
      commandArgumentHint: undefined,
      suggestions: [],
      selectedSuggestion: -1,
    }))
    setSuggestionType('none')
    setMaxColumnWidth(undefined)
    store.setState(prev =>
      prev.inlineGhostText ? { ...prev, inlineGhostText: undefined } : prev,
    )
  }, [store])

  const fetchFileSuggestions = useCallback(
    async (searchToken: string, isAtSymbol = false): Promise<void> => {
      latestSearchTokenRef.current = searchToken
      const combinedItems = await searchUnifiedSuggestions(
        dataSourcesRef.current,
        searchToken,
        mcpResources,
        agents,
        isAtSymbol,
      )
      // Discard stale results if a newer query was initiated while waiting
      if (latestSearchTokenRef.current !== searchToken) {
        return
      }
      if (combinedItems.length === 0) {
        // Inline clearSuggestions logic to avoid needing debouncedFetchFileSuggestions
        store.setState(prev => ({
          ...prev,
          commandArgumentHint: undefined,
          suggestions: [],
          selectedSuggestion: -1,
        }))
        setSuggestionType('none')
        setMaxColumnWidth(undefined)
        return
      }
      store.setState(prev => ({
        commandArgumentHint: undefined,
        suggestions: combinedItems,
        selectedSuggestion: getPreservedSelection(
          prev.suggestions,
          prev.selectedSuggestion,
          combinedItems,
        ),
      }))
      setSuggestionType(getSuggestionTypeForItems(combinedItems, 'file'))
      setMaxColumnWidth(undefined) // No fixed width for file suggestions
    },
    [mcpResources, store, setSuggestionType, setMaxColumnWidth, agents],
  )

  // Pre-warm the file index on mount so the first @-mention doesn't block.
  // The build runs in background with ~4ms event-loop yields, so it doesn't
  // delay first render — it just races the user's first @ keystroke.
  //
  // If the user types before the build finishes, they get partial results
  // from the ready chunks; when the build completes, re-fire the last
  // search so partial upgrades to full. Clears the token ref so the same
  // query isn't discarded as stale.
  //
  // The data source owns the NODE_ENV=test gate (see
  // useAppStateTypeaheadDataSources) — the subscriber still registers so
  // fileSuggestions tests that trigger a refresh directly work correctly.
  useEffect(() => {
    dataSourcesRef.current.startFileIndexRefresh()
    return dataSourcesRef.current.onFileIndexBuildComplete(() => {
      const token = latestSearchTokenRef.current
      if (token !== null) {
        latestSearchTokenRef.current = null
        void fetchFileSuggestions(token, token === '')
      }
    })
  }, [fetchFileSuggestions])

  // Debounce the file fetch operation. 50ms sits just above macOS default
  // key-repeat (~33ms) so held-delete/backspace coalesces into one search
  // instead of stuttering on each repeated key. The search itself is ~8–15ms
  // on a 270k-file index.
  const debouncedFetchFileSuggestions = useDebounceCallback(
    fetchFileSuggestions,
    50,
  )

  const fetchSlackChannels = useCallback(
    async (partial: string): Promise<void> => {
      latestSlackTokenRef.current = partial
      const channels = await getSlackChannelSuggestions(
        dataSourcesRef.current,
        partial,
      )
      if (latestSlackTokenRef.current !== partial) return
      store.setState(prev => ({
        commandArgumentHint: undefined,
        suggestions: channels,
        selectedSuggestion: getPreservedSelection(
          prev.suggestions,
          prev.selectedSuggestion,
          channels,
        ),
      }))
      setSuggestionType(getSuggestionTypeForItems(channels, 'slack-channel'))
      setMaxColumnWidth(undefined)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- data sources read via ref at call-time
    [store],
  )

  // First keystroke after # needs the MCP round-trip; subsequent keystrokes
  // that share the same first-word segment hit the cache synchronously.
  const debouncedFetchSlackChannels = useDebounceCallback(
    fetchSlackChannels,
    150,
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: data sources read via ref at call-time
  const updateSuggestions = useCallback(
    async (value: string, inputCursorOffset?: number): Promise<void> => {
      // Use provided cursor offset or fall back to ref (avoids dependency on cursorOffset)
      const effectiveCursorOffset = inputCursorOffset ?? cursorOffsetRef.current
      if (suppressSuggestions) {
        debouncedFetchFileSuggestions.cancel()
        clearSuggestions()
        return
      }

      // Note: ghost text for prompt mode is computed synchronously via syncPromptGhostText useMemo.
      // We only need to clear dropdown suggestions here when ghost text is active.
      if (
        mode === 'prompt' &&
        hasMidInputSlashCommandMatch(value, effectiveCursorOffset, commands)
      ) {
        store.setState(prev => ({
          ...prev,
          commandArgumentHint: undefined,
          suggestions: [],
          selectedSuggestion: -1,
        }))
        setSuggestionType('none')
        setMaxColumnWidth(undefined)
        return
      }

      if (mode === 'bash' && value.trim()) {
        latestBashInputRef.current = value
        const historyMatch = await getShellHistoryCompletion(
          dataSourcesRef.current,
          value,
        )
        // Discard stale results if input changed while waiting
        if (latestBashInputRef.current !== value) {
          return
        }
        if (historyMatch) {
          store.setState(prev => ({
            ...prev,
            inlineGhostText: buildShellHistoryGhostText(historyMatch, value),
          }))
          store.setState(prev => ({
            ...prev,
            commandArgumentHint: undefined,
            suggestions: [],
            selectedSuggestion: -1,
          }))
          setSuggestionType('none')
          setMaxColumnWidth(undefined)
          return
        } else {
          store.setState(prev =>
            prev.inlineGhostText
              ? { ...prev, inlineGhostText: undefined }
              : prev,
          )
        }
      }

      // Check for @ to trigger team member / named subagent suggestions
      // Must check before @ file symbol to prevent conflict
      // Skip in bash mode - @ has no special meaning in shell commands
      const dmPartialName =
        mode !== 'bash'
          ? getDirectMessagePartialName(value, effectiveCursorOffset)
          : null
      if (dmPartialName !== null) {
        // Call-time read through the data sources — reading at call-time
        // fixes staleness for named subagents added mid-session.
        const members = buildDirectMessageSuggestions(
          getAgentDirectMessages(dataSourcesRef.current),
          dmPartialName,
        )

        if (members.length > 0) {
          debouncedFetchFileSuggestions.cancel()
          store.setState(prev => ({
            commandArgumentHint: undefined,
            suggestions: members,
            selectedSuggestion: getPreservedSelection(
              prev.suggestions,
              prev.selectedSuggestion,
              members,
            ),
          }))
          setSuggestionType('agent')
          setMaxColumnWidth(undefined)
          return
        }
      }

      if (mode === 'prompt') {
        const hashToken = getHashChannelToken(value, effectiveCursorOffset)
        if (hashToken && dataSourcesRef.current.hasSlackMcpServer()) {
          debouncedFetchSlackChannels(hashToken)
          return
        } else if (suggestionType === 'slack-channel') {
          debouncedFetchSlackChannels.cancel()
          clearSuggestions()
        }
      }

      // Check for @ symbol to trigger file suggestions (including quoted paths)
      // Includes colon for MCP resources (e.g., server:resource/path)
      const hasAtSymbolMatch = hasAtSymbol(value, effectiveCursorOffset)

      // Slash command suggestions take priority over @ symbol suggestions
      const atEndWithWhitespace = isAtEndWithWhitespace(
        value,
        effectiveCursorOffset,
      )

      if (
        mode === 'prompt' &&
        isCommandInput(value) &&
        effectiveCursorOffset > 0
      ) {
        const parsedCommand = extractCommandNameAndArgs(value)

        if (
          parsedCommand &&
          parsedCommand.commandName === 'add-dir' &&
          parsedCommand.args
        ) {
          const { args } = parsedCommand

          // Clear suggestions if args end with whitespace (user is done with path)
          if (args.match(/\s+$/)) {
            debouncedFetchFileSuggestions.cancel()
            clearSuggestions()
            return
          }

          const dirSuggestions = await getDirectoryCompletions(
            dataSourcesRef.current,
            args,
          )
          if (dirSuggestions.length > 0) {
            store.setState(prev => ({
              suggestions: dirSuggestions,
              selectedSuggestion: getPreservedSelection(
                prev.suggestions,
                prev.selectedSuggestion,
                dirSuggestions,
              ),
              commandArgumentHint: undefined,
            }))
            setSuggestionType('directory')
            return
          }

          debouncedFetchFileSuggestions.cancel()
          clearSuggestions()
          return
        }

        if (
          parsedCommand &&
          parsedCommand.commandName === 'resume' &&
          parsedCommand.args !== undefined &&
          value.includes(' ')
        ) {
          const { args } = parsedCommand

          const suggestions = await searchSessionTitleSuggestions(
            dataSourcesRef.current,
            args,
          )

          if (suggestions.length > 0) {
            store.setState(prev => ({
              suggestions,
              selectedSuggestion: getPreservedSelection(
                prev.suggestions,
                prev.selectedSuggestion,
                suggestions,
              ),
              commandArgumentHint: undefined,
            }))
            setSuggestionType('custom-title')
            return
          }

          clearSuggestions()
          return
        }
      }

      if (
        mode === 'prompt' &&
        isCommandInput(value) &&
        effectiveCursorOffset > 0 &&
        !hasCommandWithArguments(atEndWithWhitespace, value)
      ) {
        const evaluation = evaluateCommandInput(value, commands)
        if (evaluation.kind === 'argument-hint') {
          store.setState(prev => ({
            ...prev,
            commandArgumentHint: evaluation.commandArgumentHint,
            suggestions: [],
            selectedSuggestion: -1,
          }))
          setSuggestionType('none')
          setMaxColumnWidth(undefined)
          return
        }

        store.setState(prev => ({
          ...prev,
          commandArgumentHint: evaluation.commandArgumentHint,
          suggestions: evaluation.commandItems,
          selectedSuggestion: evaluation.commandItems.length > 0 ? 0 : -1,
        }))
        setSuggestionType(
          evaluation.commandItems.length > 0 ? 'command' : 'none',
        )

        // Use stable width from all commands (prevents layout shift when filtering)
        if (evaluation.commandItems.length > 0) {
          setMaxColumnWidth(allCommandsMaxWidth)
        }
        return
      }

      if (suggestionType === 'command') {
        // If we had command suggestions but the input no longer starts with '/'
        // we need to clear the suggestions. However, we should not return
        // because there may be relevant @ symbol and file suggestions.
        debouncedFetchFileSuggestions.cancel()
        clearSuggestions()
      } else if (
        isCommandInput(value) &&
        hasCommandWithArguments(atEndWithWhitespace, value)
      ) {
        // If we have a command with arguments (no trailing space), clear any stale hint
        // This prevents the hint from flashing when transitioning between states
        store.setState(prev =>
          prev.commandArgumentHint
            ? { ...prev, commandArgumentHint: undefined }
            : prev,
        )
      }

      if (suggestionType === 'custom-title') {
        clearSuggestions()
      }

      if (
        suggestionType === 'agent' &&
        suggestionsRef.current.some((s: SuggestionItem) =>
          isAgentDirectMessageSuggestion(s),
        )
      ) {
        const hasAt =
          getDirectMessagePartialName(value, effectiveCursorOffset) !== null
        if (!hasAt) {
          clearSuggestions()
        }
      }

      if (hasAtSymbolMatch && mode !== 'bash') {
        const token = getPathCompletionSearchToken(value, effectiveCursorOffset)
        if (token) {
          const { kind, searchToken } = token

          // If the token after @ is path-like, use path completion instead of fuzzy search
          // This handles cases like @~/path, @./path, @/path for directory traversal
          if (kind === 'path') {
            latestPathTokenRef.current = searchToken
            const pathSuggestions = await getPathCompletions(
              dataSourcesRef.current,
              searchToken,
            )
            // Discard stale results if a newer query was initiated while waiting
            if (latestPathTokenRef.current !== searchToken) {
              return
            }
            if (pathSuggestions.length > 0) {
              store.setState(prev => ({
                suggestions: pathSuggestions,
                selectedSuggestion: getPreservedSelection(
                  prev.suggestions,
                  prev.selectedSuggestion,
                  pathSuggestions,
                ),
                commandArgumentHint: undefined,
              }))
              setSuggestionType('directory')
              return
            }
          }

          // Skip if we already fetched for this exact token (prevents loop from
          // suggestions dependency causing updateSuggestions to be recreated)
          if (latestSearchTokenRef.current === searchToken) {
            return
          }
          void debouncedFetchFileSuggestions(searchToken, true)
          return
        }
      }

      if (suggestionType === 'file') {
        const completionToken = extractCompletionToken(
          value,
          effectiveCursorOffset,
          true,
        )
        if (completionToken) {
          const searchToken = extractSearchToken(completionToken)
          // Skip if we already fetched for this exact token
          if (latestSearchTokenRef.current === searchToken) {
            return
          }
          void debouncedFetchFileSuggestions(searchToken, false)
        } else {
          debouncedFetchFileSuggestions.cancel()
          clearSuggestions()
        }
      }

      if (suggestionType === 'shell') {
        const inputSnapshot = (
          suggestionsRef.current[0]?.metadata as { inputSnapshot?: string }
        )?.inputSnapshot

        if (mode !== 'bash' || value !== inputSnapshot) {
          debouncedFetchFileSuggestions.cancel()
          clearSuggestions()
        }
      }
    },
    [
      suggestionType,
      commands,
      store,
      clearSuggestions,
      debouncedFetchFileSuggestions,
      debouncedFetchSlackChannels,
      mode,
      suppressSuggestions,
      // Note: using suggestionsRef instead of suggestions to avoid recreating
      // this callback when only selectedSuggestion changes (not the suggestions list)
      allCommandsMaxWidth,
    ],
  )

  // Note: We intentionally don't depend on cursorOffset here - cursor movement alone
  // shouldn't re-trigger suggestions. The cursorOffsetRef is used to get the current
  // position when needed without causing re-renders.
  useEffect(() => {
    if (dismissedForInputRef.current === input) {
      return
    }
    // When the actual input text changes (not just updateSuggestions being recreated),
    // reset the search token ref so the same query can be re-fetched.
    // This fixes: type @readme.md, clear, retype @readme.md → no suggestions.
    if (prevInputRef.current !== input) {
      prevInputRef.current = input
      latestSearchTokenRef.current = null
    }
    dismissedForInputRef.current = null
    void updateSuggestions(input)
  }, [input, updateSuggestions])

  const handleTab = useCallback(async () => {
    if (effectiveGhostText) {
      if (mode === 'bash') {
        onInputChange(effectiveGhostText.fullCommand)
        setCursorOffset(effectiveGhostText.fullCommand.length)
        store.setState(prev =>
          prev.inlineGhostText ? { ...prev, inlineGhostText: undefined } : prev,
        )
        return
      }

      const applied = buildPromptGhostTextApplication({
        input,
        cursorOffset,
        ghostText: effectiveGhostText,
      })
      if (applied) {
        onInputChange(applied.newInput)
        setCursorOffset(applied.cursorOffset)
        return
      }
    }

    if (suggestions.length > 0) {
      // Cancel any pending debounced fetches to prevent flicker when accepting
      debouncedFetchFileSuggestions.cancel()
      debouncedFetchSlackChannels.cancel()

      const { index, suggestion } = getTabSelection(
        suggestions,
        selectedSuggestion,
      )

      if (suggestionType === 'command' && index < suggestions.length) {
        if (suggestion) {
          applyCommandSuggestion(
            suggestion,
            false, // don't execute on tab
            commands,
            onInputChange,
            setCursorOffset,
            onSubmit,
          )
          clearSuggestions()
        }
      } else if (suggestionType === 'custom-title' && suggestions.length > 0) {
        if (suggestion) {
          const newInput = buildResumeInputFromSuggestion(suggestion)
          onInputChange(newInput)
          setCursorOffset(newInput.length)
          clearSuggestions()
        }
      } else if (suggestionType === 'directory' && suggestions.length > 0) {
        const suggestion = suggestions[index]
        if (suggestion) {
          const isInCommandContext = isCommandInput(input)

          let newInput: string
          if (isInCommandContext) {
            const spaceIndex = input.indexOf(' ')
            const commandPart = input.slice(0, spaceIndex + 1) // Include the space
            const cmdSuffix =
              isPathMetadata(suggestion.metadata) &&
              suggestion.metadata.type === 'directory'
                ? '/'
                : ' '
            newInput = commandPart + suggestion.id + cmdSuffix

            onInputChange(newInput)
            setCursorOffset(newInput.length)

            if (
              isPathMetadata(suggestion.metadata) &&
              suggestion.metadata.type === 'directory'
            ) {
              store.setState(prev => ({
                ...prev,
                commandArgumentHint: undefined,
              }))
              void updateSuggestions(newInput, newInput.length)
            } else {
              clearSuggestions()
            }
          } else {
            // Try to get token with @ prefix first to check if already prefixed
            const completionTokenWithAt = extractCompletionToken(
              input,
              cursorOffset,
              true,
            )
            const completionToken =
              completionTokenWithAt ??
              extractCompletionToken(input, cursorOffset, false)

            if (completionToken) {
              const isDir =
                isPathMetadata(suggestion.metadata) &&
                suggestion.metadata.type === 'directory'
              const result = applyDirectorySuggestion(
                input,
                suggestion.id,
                completionToken.startPos,
                completionToken.token.length,
                isDir,
              )
              newInput = result.newInput

              onInputChange(newInput)
              setCursorOffset(result.cursorPos)

              if (isDir) {
                store.setState(prev => ({
                  ...prev,
                  commandArgumentHint: undefined,
                }))
                void updateSuggestions(newInput, result.cursorPos)
              } else {
                clearSuggestions()
              }
            } else {
              // No completion token found (e.g., cursor after space) - just clear suggestions
              // without modifying input to avoid data loss
              clearSuggestions()
            }
          }
        }
      } else if (suggestionType === 'shell' && suggestions.length > 0) {
        const suggestion = suggestions[index]
        if (suggestion) {
          const metadata = suggestion.metadata as
            | { completionType: ShellCompletionType }
            | undefined
          applyShellSuggestion(
            suggestion,
            input,
            cursorOffset,
            onInputChange,
            setCursorOffset,
            metadata?.completionType,
          )
          clearSuggestions()
        }
      } else if (
        suggestionType === 'agent' &&
        suggestions.length > 0 &&
        isAgentDirectMessageSuggestion(suggestions[index])
      ) {
        const suggestion = suggestions[index]
        if (suggestion) {
          applyTriggerSuggestion(
            suggestion,
            input,
            cursorOffset,
            DM_MEMBER_RE,
            onInputChange,
            setCursorOffset,
          )
          clearSuggestions()
        }
      } else if (suggestionType === 'slack-channel' && suggestions.length > 0) {
        const suggestion = suggestions[index]
        if (suggestion) {
          applyTriggerSuggestion(
            suggestion,
            input,
            cursorOffset,
            HASH_CHANNEL_RE,
            onInputChange,
            setCursorOffset,
          )
          clearSuggestions()
        }
      } else if (suggestionType === 'file' && suggestions.length > 0) {
        const completionToken = extractCompletionToken(
          input,
          cursorOffset,
          true,
        )
        if (!completionToken) {
          clearSuggestions()
          return
        }

        const commonPrefix = findLongestCommonPrefix(suggestions)

        // Determine if token starts with @ to preserve it during replacement
        const hasAtPrefix = completionToken.token.startsWith('@')
        // The effective token length excludes the @ and quotes if present
        let effectiveTokenLength: number
        if (completionToken.isQuoted) {
          effectiveTokenLength = completionToken.token
            .slice(2)
            .replace(/"$/, '').length
        } else if (hasAtPrefix) {
          effectiveTokenLength = completionToken.token.length - 1
        } else {
          effectiveTokenLength = completionToken.token.length
        }

        if (commonPrefix.length > effectiveTokenLength) {
          const replacementValue = formatReplacementValue({
            displayText: commonPrefix,
            mode,
            hasAtPrefix,
            needsQuotes: false, // common prefix doesn't need quotes unless already quoted
            isQuoted: completionToken.isQuoted,
            isComplete: false,
          })

          applyFileSuggestion(
            replacementValue,
            input,
            completionToken.token,
            completionToken.startPos,
            onInputChange,
            setCursorOffset,
          )
          // Don't clear suggestions so user can continue typing or select a specific option
          // Instead, update for the new prefix
          void updateSuggestions(
            input.replace(completionToken.token, replacementValue),
            cursorOffset,
          )
        } else if (index < suggestions.length) {
          const suggestion = suggestions[index]
          if (suggestion) {
            const needsQuotes = suggestion.displayText.includes(' ')
            const replacementValue = formatReplacementValue({
              displayText: suggestion.displayText,
              mode,
              hasAtPrefix,
              needsQuotes,
              isQuoted: completionToken.isQuoted,
              isComplete: true,
            })

            applyFileSuggestion(
              replacementValue,
              input,
              completionToken.token,
              completionToken.startPos,
              onInputChange,
              setCursorOffset,
            )
            clearSuggestions()
          }
        }
      }
    } else if (input.trim() !== '') {
      let suggestionType: SuggestionType
      let suggestionItems: SuggestionItem[]

      if (mode === 'bash') {
        suggestionType = 'shell'
        // This should be very fast, taking <10ms
        const bashSuggestions = await generateBashSuggestions(
          dataSourcesRef.current.getShellCompletions,
          input,
          cursorOffset,
        )
        if (bashSuggestions.length === 1) {
          const suggestion = bashSuggestions[0]
          if (suggestion) {
            const metadata = suggestion.metadata as
              | { completionType: ShellCompletionType }
              | undefined
            applyShellSuggestion(
              suggestion,
              input,
              cursorOffset,
              onInputChange,
              setCursorOffset,
              metadata?.completionType,
            )
          }
          suggestionItems = []
        } else {
          suggestionItems = bashSuggestions
        }
      } else {
        suggestionType = 'file'
        const completionInfo = extractCompletionToken(input, cursorOffset, true)
        if (completionInfo) {
          const isAtSymbol = completionInfo.token.startsWith('@')
          const searchToken = isAtSymbol
            ? completionInfo.token.substring(1)
            : completionInfo.token

          suggestionItems = await searchUnifiedSuggestions(
            dataSourcesRef.current,
            searchToken,
            mcpResources,
            agents,
            isAtSymbol,
          )
        } else {
          suggestionItems = []
        }
      }

      if (suggestionItems.length > 0) {
        store.setState(prev => ({
          commandArgumentHint: undefined,
          suggestions: suggestionItems,
          selectedSuggestion: getPreservedSelection(
            prev.suggestions,
            prev.selectedSuggestion,
            suggestionItems,
          ),
        }))
        setSuggestionType(suggestionType)
        setMaxColumnWidth(undefined)
      }
    }
  }, [
    suggestions,
    selectedSuggestion,
    input,
    suggestionType,
    commands,
    mode,
    onInputChange,
    setCursorOffset,
    onSubmit,
    clearSuggestions,
    cursorOffset,
    updateSuggestions,
    mcpResources,
    store,
    agents,
    debouncedFetchFileSuggestions,
    debouncedFetchSlackChannels,
    effectiveGhostText,
  ])

  const handleEnter = useCallback(() => {
    if (selectedSuggestion < 0 || suggestions.length === 0) return

    const suggestion = suggestions[selectedSuggestion]

    if (
      suggestionType === 'command' &&
      selectedSuggestion < suggestions.length
    ) {
      if (suggestion) {
        applyCommandSuggestion(
          suggestion,
          true, // execute on return
          commands,
          onInputChange,
          setCursorOffset,
          onSubmit,
        )
        debouncedFetchFileSuggestions.cancel()
        clearSuggestions()
      }
    } else if (
      suggestionType === 'custom-title' &&
      selectedSuggestion < suggestions.length
    ) {
      if (suggestion) {
        const newInput = buildResumeInputFromSuggestion(suggestion)
        onInputChange(newInput)
        setCursorOffset(newInput.length)
        onSubmit(newInput, /* isSubmittingSlashCommand */ true)
        debouncedFetchFileSuggestions.cancel()
        clearSuggestions()
      }
    } else if (
      suggestionType === 'shell' &&
      selectedSuggestion < suggestions.length
    ) {
      const suggestion = suggestions[selectedSuggestion]
      if (suggestion) {
        const metadata = suggestion.metadata as
          | { completionType: ShellCompletionType }
          | undefined
        applyShellSuggestion(
          suggestion,
          input,
          cursorOffset,
          onInputChange,
          setCursorOffset,
          metadata?.completionType,
        )
        debouncedFetchFileSuggestions.cancel()
        clearSuggestions()
      }
    } else if (
      suggestionType === 'agent' &&
      selectedSuggestion < suggestions.length &&
      isAgentDirectMessageSuggestion(suggestion)
    ) {
      applyTriggerSuggestion(
        suggestion,
        input,
        cursorOffset,
        DM_MEMBER_RE,
        onInputChange,
        setCursorOffset,
      )
      debouncedFetchFileSuggestions.cancel()
      clearSuggestions()
    } else if (
      suggestionType === 'slack-channel' &&
      selectedSuggestion < suggestions.length
    ) {
      if (suggestion) {
        applyTriggerSuggestion(
          suggestion,
          input,
          cursorOffset,
          HASH_CHANNEL_RE,
          onInputChange,
          setCursorOffset,
        )
        debouncedFetchSlackChannels.cancel()
        clearSuggestions()
      }
    } else if (
      suggestionType === 'file' &&
      selectedSuggestion < suggestions.length
    ) {
      const completionInfo = extractCompletionToken(input, cursorOffset, true)
      if (completionInfo) {
        if (suggestion) {
          const hasAtPrefix = completionInfo.token.startsWith('@')
          const needsQuotes = suggestion.displayText.includes(' ')
          const replacementValue = formatReplacementValue({
            displayText: suggestion.displayText,
            mode,
            hasAtPrefix,
            needsQuotes,
            isQuoted: completionInfo.isQuoted,
            isComplete: true,
          })

          applyFileSuggestion(
            replacementValue,
            input,
            completionInfo.token,
            completionInfo.startPos,
            onInputChange,
            setCursorOffset,
          )
          debouncedFetchFileSuggestions.cancel()
          clearSuggestions()
        }
      }
    } else if (
      suggestionType === 'directory' &&
      selectedSuggestion < suggestions.length
    ) {
      if (suggestion) {
        // In command context (e.g., /add-dir), Enter submits the command
        // rather than applying the directory suggestion. Just clear
        // suggestions and let the submit handler process the current input.
        if (isCommandInput(input)) {
          debouncedFetchFileSuggestions.cancel()
          clearSuggestions()
          return
        }

        const completionTokenWithAt = extractCompletionToken(
          input,
          cursorOffset,
          true,
        )
        const completionToken =
          completionTokenWithAt ??
          extractCompletionToken(input, cursorOffset, false)

        if (completionToken) {
          const isDir =
            isPathMetadata(suggestion.metadata) &&
            suggestion.metadata.type === 'directory'
          const result = applyDirectorySuggestion(
            input,
            suggestion.id,
            completionToken.startPos,
            completionToken.token.length,
            isDir,
          )
          onInputChange(result.newInput)
          setCursorOffset(result.cursorPos)
        }
        // If no completion token found (e.g., cursor after space), don't modify input
        // to avoid data loss - just clear suggestions

        debouncedFetchFileSuggestions.cancel()
        clearSuggestions()
      }
    }
  }, [
    suggestions,
    selectedSuggestion,
    suggestionType,
    commands,
    input,
    cursorOffset,
    mode,
    onInputChange,
    setCursorOffset,
    onSubmit,
    clearSuggestions,
    debouncedFetchFileSuggestions,
    debouncedFetchSlackChannels,
  ])

  const handleAutocompleteAccept = useCallback(() => {
    void handleTab()
  }, [handleTab])

  const handleAutocompleteDismiss = useCallback(() => {
    debouncedFetchFileSuggestions.cancel()
    debouncedFetchSlackChannels.cancel()
    clearSuggestions()
    // Remember the input when dismissed to prevent immediate re-triggering
    dismissedForInputRef.current = input
  }, [
    debouncedFetchFileSuggestions,
    debouncedFetchSlackChannels,
    clearSuggestions,
    input,
  ])

  const handleAutocompletePrevious = useCallback(() => {
    store.setState(prev => ({
      ...prev,
      selectedSuggestion: getPreviousSuggestionIndex(
        prev.selectedSuggestion,
        suggestions.length,
      ),
    }))
  }, [suggestions.length, store])

  const handleAutocompleteNext = useCallback(() => {
    store.setState(prev => ({
      ...prev,
      selectedSuggestion: getNextSuggestionIndex(
        prev.selectedSuggestion,
        suggestions.length,
      ),
    }))
  }, [suggestions.length, store])

  const autocompleteHandlers = useMemo(
    () => ({
      'autocomplete:accept': handleAutocompleteAccept,
      'autocomplete:dismiss': handleAutocompleteDismiss,
      'autocomplete:previous': handleAutocompletePrevious,
      'autocomplete:next': handleAutocompleteNext,
    }),
    [
      handleAutocompleteAccept,
      handleAutocompleteDismiss,
      handleAutocompletePrevious,
      handleAutocompleteNext,
    ],
  )

  // Register autocomplete as an overlay so CancelRequestHandler defers ESC handling
  // This ensures ESC dismisses autocomplete before canceling running tasks
  const isAutocompleteActive = suggestions.length > 0 || !!effectiveGhostText
  const isModalOverlayActive = useIsModalOverlayActive()
  useRegisterOverlay('autocomplete', isAutocompleteActive)
  // Register Autocomplete context so it appears in activeContexts for other handlers.
  // This allows Chat's resolver to see Autocomplete and defer to its bindings for up/down.
  useRegisterKeybindingContext('Autocomplete', isAutocompleteActive)

  // Disable autocomplete keybindings when a modal overlay (e.g., DiffDialog) is active,
  // so escape reaches the overlay's handler instead of dismissing autocomplete
  useKeybindings(autocompleteHandlers, {
    context: 'Autocomplete',
    isActive: isAutocompleteActive && !isModalOverlayActive,
  })

  function acceptSuggestionText(text: string): void {
    const accepted = resolvePromptSuggestionAcceptance(text)
    if (accepted.mode !== 'prompt' && onModeChange) {
      onModeChange(accepted.mode)
      onInputChange(accepted.strippedInput)
      setCursorOffset(accepted.strippedInput.length)
    } else {
      onInputChange(text)
      setCursorOffset(text.length)
    }
  }

  // Handle keyboard input for behaviors not covered by keybindings
  const handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'right' && !isViewingAgent) {
      const suggestionText = promptSuggestion.text
      const suggestionShownAt = promptSuggestion.shownAt
      if (suggestionText && suggestionShownAt > 0 && input === '') {
        markAccepted()
        acceptSuggestionText(suggestionText)
        e.stopImmediatePropagation()
        return
      }
    }

    // Don't handle tab if shift is pressed (used for mode cycle)
    if (e.key === 'tab' && !e.shift) {
      if (suggestions.length > 0 || effectiveGhostText) {
        return
      }
      const suggestionText = promptSuggestion.text
      const suggestionShownAt = promptSuggestion.shownAt
      if (
        suggestionText &&
        suggestionShownAt > 0 &&
        input === '' &&
        !isViewingAgent
      ) {
        e.preventDefault()
        markAccepted()
        acceptSuggestionText(suggestionText)
        return
      }
      if (input.trim() === '') {
        e.preventDefault()
        dataSourcesRef.current.addNotification({
          key: 'thinking-toggle-hint',
          text: `Use ${thinkingToggleShortcut} to toggle thinking`,
          priority: 'immediate',
          timeoutMs: 3000,
        })
      }
      return
    }

    if (suggestions.length === 0) return

    // Skip if we're in the middle of a chord sequence to allow chords like ctrl+f n
    const hasPendingChord = keybindingContext?.pendingChord != null
    if (e.ctrl && e.key === 'n' && !hasPendingChord) {
      e.preventDefault()
      handleAutocompleteNext()
      return
    }

    if (e.ctrl && e.key === 'p' && !hasPendingChord) {
      e.preventDefault()
      handleAutocompletePrevious()
      return
    }

    // Shift+Enter and Meta+Enter insert newlines (handled by useTextInput),
    // so don't accept the suggestion for those.
    if (e.key === 'return' && !e.shift && !e.meta) {
      e.preventDefault()
      handleEnter()
    }
  }

  // handleKeyDown is consumed by PromptInput's dispatch-target container
  // (<Box onKeyDown>) — see PromptInput's handlePromptKeyDown. Stopping
  // propagation here consumes the key: the input emitter is suppressed, so
  // useInput listeners (submit, BaseTextInput) never see it.

  return {
    suggestionsState,
    maxColumnWidth,
    handleKeyDown,
  }
}
