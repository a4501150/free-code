import chalk from 'chalk'
import * as path from 'path'
import stripAnsi from 'strip-ansi'
import { isCompanionVisible } from '../../buddy/companion.js'
import { isCoordinatorMode } from '../../coordinator/coordinatorMode.js'
import { getNativeCSIuTerminalDisplayName } from '../../commands/terminalSetup/terminalSetup.js'
import { findBuddyTriggerPositions } from '../../buddy/keyword.js'
import { hasCommand } from '../../commands/commandHelpers.js'
import { isUltrareviewEnabled } from '../../commands/review/ultrareviewEnabled.js'
import type { Command } from '../../commands.js'
import {
  formatImageRef,
  formatPastedTextRef,
  getPastedTextRefNumLines,
  parseReferences,
} from '../../history.js'
import type { IDEAtMentioned } from '../../hooks/useIdeAtMentioned.js'
import { getShortcutDisplay } from '../../keybindings/shortcutFormat.js'
import type { MCPServerConnection } from '../../services/mcp/types.js'
import {
  getActiveAgentForInput,
  type ActiveAgentForInput,
} from '../../state/selectors.js'
import { getScopedBackgroundTasks } from '../../state/agentViewHelpers.js'
import type { AppState, FooterItem } from '../../state/AppStateStore.js'
import { isLocalAgentTask } from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import { isPillVisibleTask } from '../../tasks/pillTaskFilter.js'
import type { TaskState } from '../../tasks/types.js'
import { getAgentColor } from '../../tools/AgentTool/agentColorManager.js'
import type { AgentId } from '../../types/ids.js'
import type { Message } from '../../types/message.js'
import type {
  PromptInputMode,
  QueuedCommand,
} from '../../types/textInputTypes.js'
import { count } from '../../utils/array.js'
import type { PastedContent } from '../../utils/config.js'
import { getCwd } from '../../utils/cwd.js'
import { logForDebugging } from '../../utils/debug.js'
import { env } from '../../utils/env.js'
import { errorMessage } from '../../utils/errors.js'
import { isBilledAsExtraUsage } from '../../utils/extraUsage.js'
import {
  getFastModeUnavailableReason,
  getInitialFastModeSetting,
  isFastModeAvailable,
  isFastModeCooldown,
  isFastModeSupportedByModel,
} from '../../utils/fastMode.js'
import {
  getImageFromClipboard,
  PASTE_THRESHOLD,
} from '../../utils/imagePaste.js'
import type { ImageDimensions } from '../../utils/imageResizer.js'
import { cacheImagePath, storeImage } from '../../utils/imageStore.js'
import {
  isQueuedCommandEditable,
  popAllEditable,
} from '../../utils/messageQueueManager.js'
import {
  isMacosOptionChar,
  MACOS_OPTION_SPECIAL_CHARS,
} from '../../utils/keyboardShortcuts.js'
import { modelDisplayString } from '../../utils/model/model.js'
import { getPlatform } from '../../utils/platform.js'
import { editPromptInEditor } from '../../utils/promptEditor.js'
import { findBtwTriggerPositions } from '../../utils/sideQuestion.js'
import { findSlashCommandPositions } from '../../utils/suggestions/commandSuggestions.js'
import {
  findSlackChannelPositions,
  hasSlackMcpServer,
} from '../../utils/suggestions/slackChannelSuggestions.js'
import type { TextHighlight } from '../../utils/textHighlighting.js'
import type { Theme } from '../../utils/theme.js'
import {
  findThinkingTriggerPositions,
  getRainbowColor,
  isUltrathinkEnabled,
} from '../../utils/thinking.js'
import { findUltrareviewTriggerPositions } from '../../utils/ultrareview/keyword.js'
import { getEffortNotificationText } from '../EffortIndicator.js'
import { getFastIconString } from '../FastIcon.js'
import { getModeFromInput, getValueFromInput } from './inputModes.js'
import { isNonSpacePrintable } from './utils.js'
import type { Key } from '../../ink.js'

export type ImageRefPosition = { start: number; end: number }

export function getMacosOptionMetaHint(char: string): {
  shortcut: string
  terminalName: string | null
} | null {
  if (getPlatform() !== 'macos' || !isMacosOptionChar(char)) return null
  return {
    shortcut: MACOS_OPTION_SPECIAL_CHARS[char]!,
    terminalName: getNativeCSIuTerminalDisplayName(),
  }
}

export function shouldShowUltrathinkNotification(
  thinkTriggerCount: number,
): boolean {
  return thinkTriggerCount > 0 && isUltrathinkEnabled()
}

export function shouldShowUltrareviewNotification(
  ultrareviewTriggerCount: number,
): boolean {
  return isUltrareviewEnabled() && ultrareviewTriggerCount > 0
}

export function parseDisplayedHistoryInput(display: string): {
  mode: PromptInputMode
  value: string
} {
  const mode = getModeFromInput(display)
  return { mode, value: getValueFromInput(display) }
}

export function derivePromptTriggerPositions({
  displayedValue,
  commands,
  mcpClients,
}: {
  displayedValue: string
  commands: Command[]
  mcpClients: MCPServerConnection[]
}) {
  const thinkTriggers = findThinkingTriggerPositions(displayedValue)
  const ultrareviewTriggers = isUltrareviewEnabled()
    ? findUltrareviewTriggerPositions(displayedValue)
    : []
  const btwTriggers = findBtwTriggerPositions(displayedValue)
  const buddyTriggers = findBuddyTriggerPositions(displayedValue)
  const slashCommandTriggers = findSlashCommandPositions(displayedValue).filter(
    pos => {
      const commandName = displayedValue.slice(pos.start + 1, pos.end)
      return hasCommand(commandName, commands)
    },
  )
  const slackChannelTriggers = hasSlackMcpServer(mcpClients)
    ? findSlackChannelPositions(displayedValue)
    : []
  const imageRefPositions = parseReferences(displayedValue)
    .filter(r => r.match.startsWith('[Image'))
    .map(r => ({ start: r.index, end: r.index + r.match.length }))

  return {
    thinkTriggers,
    ultrareviewTriggers,
    btwTriggers,
    buddyTriggers,
    slashCommandTriggers,
    slackChannelTriggers,
    imageRefPositions,
  }
}

export function getCursorAtImageChip(
  imageRefPositions: ImageRefPosition[],
  cursorOffset: number,
): boolean {
  return imageRefPositions.some(r => r.start === cursorOffset)
}

export function getSnappedCursorOffset(
  imageRefPositions: ImageRefPosition[],
  cursorOffset: number,
): number | undefined {
  // up/down movement or a fullscreen click can land the cursor strictly
  // inside a chip; snap to the nearer boundary so it's never editable
  // char-by-char.
  const inside = imageRefPositions.find(
    r => cursorOffset > r.start && cursorOffset < r.end,
  )
  if (!inside) return undefined
  const mid = (inside.start + inside.end) / 2
  return cursorOffset < mid ? inside.start : inside.end
}

export function buildPromptHighlights({
  imageRefPositions,
  cursorOffset,
  isSearchingHistory,
  historyQuery,
  historyMatch,
  historyFailedMatch,
  triggers,
}: {
  imageRefPositions: ImageRefPosition[]
  cursorOffset: number
  isSearchingHistory: boolean
  historyQuery: string
  historyMatch: unknown
  historyFailedMatch: boolean
  triggers: ReturnType<typeof derivePromptTriggerPositions>
}): TextHighlight[] {
  const highlights: TextHighlight[] = []

  // Invert the [Image #N] chip when the cursor is at chip.start (the
  // "selected" state) so backspace-to-delete is visually obvious.
  for (const ref of imageRefPositions) {
    if (cursorOffset === ref.start) {
      highlights.push({
        start: ref.start,
        end: ref.end,
        color: undefined,
        inverse: true,
        priority: 8,
      })
    }
  }

  if (isSearchingHistory && historyMatch && !historyFailedMatch) {
    highlights.push({
      start: cursorOffset,
      end: cursorOffset + historyQuery.length,
      color: 'warning',
      priority: 20,
    })
  }

  for (const trigger of triggers.btwTriggers) {
    highlights.push({
      start: trigger.start,
      end: trigger.end,
      color: 'warning',
      priority: 15,
    })
  }

  for (const trigger of triggers.slashCommandTriggers) {
    highlights.push({
      start: trigger.start,
      end: trigger.end,
      color: 'suggestion',
      priority: 5,
    })
  }

  for (const trigger of triggers.slackChannelTriggers) {
    highlights.push({
      start: trigger.start,
      end: trigger.end,
      color: 'suggestion',
      priority: 5,
    })
  }

  // Rainbow highlighting for ultrathink keyword (per-character cycling colors)
  if (isUltrathinkEnabled()) {
    for (const trigger of triggers.thinkTriggers) {
      for (let i = trigger.start; i < trigger.end; i++) {
        highlights.push({
          start: i,
          end: i + 1,
          color: getRainbowColor(i - trigger.start),
          shimmerColor: getRainbowColor(i - trigger.start, true),
          priority: 10,
        })
      }
    }
  }

  for (const trigger of triggers.ultrareviewTriggers) {
    for (let i = trigger.start; i < trigger.end; i++) {
      highlights.push({
        start: i,
        end: i + 1,
        color: getRainbowColor(i - trigger.start),
        shimmerColor: getRainbowColor(i - trigger.start, true),
        priority: 10,
      })
    }
  }

  for (const trigger of triggers.buddyTriggers) {
    for (let i = trigger.start; i < trigger.end; i++) {
      highlights.push({
        start: i,
        end: i + 1,
        color: getRainbowColor(i - trigger.start),
        shimmerColor: getRainbowColor(i - trigger.start, true),
        priority: 10,
      })
    }
  }

  return highlights
}

export function resolveViewedAgentInfo({
  tasks,
  viewingAgentTaskId,
  agentNameRegistry,
}: {
  tasks: Record<string, TaskState>
  viewingAgentTaskId: string | undefined
  agentNameRegistry: ReadonlyMap<string, AgentId>
}): { viewingAgentName?: string; viewingAgentColor?: keyof Theme } {
  // Viewing a background agent: show @name on the prompt in the agent's color.
  const viewedLocalAgent = viewingAgentTaskId
    ? (() => {
        const t = tasks[viewingAgentTaskId]
        return t && isLocalAgentTask(t) ? t : undefined
      })()
    : undefined
  const viewingAgentName = viewedLocalAgent
    ? [...agentNameRegistry.entries()].find(
        ([, id]) => id === viewedLocalAgent.id,
      )?.[0]
    : undefined
  const viewingAgentColor = viewedLocalAgent
    ? getAgentColor(viewedLocalAgent.agentType)
    : undefined
  return { viewingAgentName, viewingAgentColor }
}

export function getRunningTaskCount(tasks: Record<string, TaskState>): number {
  return count(Object.values(tasks), t => t.status === 'running')
}

export function buildFooterItems({
  tasksFooterVisible,
  bagelFooterVisible,
  companionFooterVisible,
}: {
  tasksFooterVisible: boolean
  bagelFooterVisible: boolean
  companionFooterVisible: boolean
}): FooterItem[] {
  return [
    tasksFooterVisible && 'tasks',
    bagelFooterVisible && 'bagel',
    companionFooterVisible && 'companion',
  ].filter(Boolean) as FooterItem[]
}

export function hasBackgroundTaskPill({
  tasks,
  viewingAgentTaskId,
}: {
  tasks: Record<string, TaskState>
  viewingAgentTaskId: string | undefined
}): boolean {
  const isCoordinatorModeActive = isCoordinatorMode()
  return Object.values(
    getScopedBackgroundTasks(tasks, viewingAgentTaskId),
  ).some(t => isPillVisibleTask(t, isCoordinatorModeActive))
}

export type InputChangePlan =
  | { kind: 'toggle-help' }
  | { kind: 'set-mode'; mode: PromptInputMode }
  | {
      kind: 'replace-with-mode'
      mode: PromptInputMode
      value: string
    }
  | {
      kind: 'edit'
      value: string
      pushToBuffer: boolean
    }

export function planInputChange({
  value,
  input,
  cursorOffset,
}: {
  value: string
  input: string
  cursorOffset: number
}): InputChangePlan {
  if (value === '?') {
    return { kind: 'toggle-help' }
  }

  const isSingleCharInsertion = value.length === input.length + 1
  const insertedAtStart = cursorOffset === 0
  const mode = getModeFromInput(value)

  if (insertedAtStart && mode !== 'prompt') {
    if (isSingleCharInsertion) {
      return { kind: 'set-mode', mode }
    }
    if (input.length === 0) {
      return {
        kind: 'replace-with-mode',
        mode,
        value: getValueFromInput(value).replaceAll('\t', '    '),
      }
    }
  }

  const processedValue = value.replaceAll('\t', '    ')
  return {
    kind: 'edit',
    value: processedValue,
    pushToBuffer: input !== processedValue,
  }
}

export function getInitialNextPasteId(messages: Message[]): number {
  return getMaxPasteId(messages) + 1
}

/** Highest paste id present in the transcript (0 when none). The caller
 *  bumps by one to get the next id — transcriptFacts.maxPasteId reports the
 *  same fact for hosts without the message array. Handles --continue/--resume
 *  ID collisions. */
export function getMaxPasteId(messages: Message[]): number {
  let maxId = 0
  for (const message of messages) {
    if (message.type === 'user') {
      if (message.imagePasteIds) {
        for (const id of message.imagePasteIds) {
          if (id > maxId) maxId = id
        }
      }
      if (Array.isArray(message.message.content)) {
        for (const block of message.message.content) {
          if (block.type === 'text') {
            const refs = parseReferences(block.text)
            for (const ref of refs) {
              if (ref.id > maxId) maxId = ref.id
            }
          }
        }
      }
    }
  }
  return maxId
}

export function createPromptImageContent({
  pasteId,
  image,
  mediaType,
  filename,
  dimensions,
  sourcePath,
}: {
  pasteId: number
  image: string
  mediaType?: string
  filename?: string
  dimensions?: ImageDimensions
  sourcePath?: string
}): PastedContent {
  return {
    id: pasteId,
    type: 'image',
    content: image,
    mediaType: mediaType || 'image/png',
    filename: filename || 'Pasted image',
    dimensions,
    sourcePath,
  }
}

export function persistPromptImageContent(content: PastedContent): void {
  // Cache path immediately (fast) so links work on render
  cacheImagePath(content)
  void storeImage(content)
}

export function pruneOrphanedPastedImages(
  prev: Record<number, PastedContent>,
  input: string,
): Record<number, PastedContent> {
  // Prune images whose [Image #N] placeholder is no longer in the input text.
  // Covers pill backspace, Ctrl+U, char-by-char deletion — any edit that drops
  // the ref. onImagePaste batches setPastedContents + insertTextAtCursor in the
  // same event, so the effect sees the placeholder already present.
  const referencedIds = new Set(parseReferences(input).map(r => r.id))
  const orphaned = Object.values(prev).filter(
    c => c.type === 'image' && !referencedIds.has(c.id),
  )
  if (orphaned.length === 0) return prev
  const next = { ...prev }
  for (const img of orphaned) delete next[img.id]
  return next
}

export function planTextPaste({
  rawText,
  input,
  terminalRows,
}: {
  rawText: string
  input: string
  terminalRows: number
}): {
  modeChange: PromptInputMode | null
  text: string
  numLines: number
  shouldCollapse: boolean
} {
  let text = stripAnsi(rawText).replace(/\r/g, '\n').replaceAll('\t', '    ')
  let modeChange: PromptInputMode | null = null

  // Match typed/auto-suggest: `!cmd` pasted into empty input enters bash mode.
  if (input.length === 0) {
    const pastedMode = getModeFromInput(text)
    if (pastedMode !== 'prompt') {
      modeChange = pastedMode
      text = getValueFromInput(text)
    }
  }

  const numLines = getPastedTextRefNumLines(text)
  // Limit the number of lines to show in the input
  // If the overall layout is too high then Ink will repaint
  // the entire terminal.
  // The actual required height is dependent on the content, this
  // is just an estimate.
  const maxLines = Math.min(terminalRows - 10, 2)
  const shouldCollapse = text.length > PASTE_THRESHOLD || numLines > maxLines

  return { modeChange, text, numLines, shouldCollapse }
}

export function createPromptTextPastedContent(
  pasteId: number,
  text: string,
): PastedContent {
  return {
    id: pasteId,
    type: 'text',
    content: text,
  }
}

export function getNoClipboardImageMessage(): string {
  const shortcutDisplay = getShortcutDisplay('chat:imagePaste', 'Chat')
  return env.isSSH()
    ? "No image found in clipboard. You're SSH'd; try scp?"
    : `No image found in clipboard. Use ${shortcutDisplay} to paste images.`
}

export async function readImageFromClipboard(): Promise<{
  image?: { base64: string; mediaType?: string }
  noImageMessage?: string
}> {
  const imageData = await getImageFromClipboard()
  if (imageData) {
    return { image: imageData }
  }
  return { noImageMessage: getNoClipboardImageMessage() }
}

export function buildIdeAtMentionText({
  atMentioned,
  input,
  cursorOffset,
}: {
  atMentioned: IDEAtMentioned
  input: string
  cursorOffset: number
}): string {
  let atMentionedText: string
  const relativePath = path.relative(getCwd(), atMentioned.filePath)
  if (atMentioned.lineStart && atMentioned.lineEnd) {
    atMentionedText =
      atMentioned.lineStart === atMentioned.lineEnd
        ? `@${relativePath}#L${atMentioned.lineStart} `
        : `@${relativePath}#L${atMentioned.lineStart}-${atMentioned.lineEnd} `
  } else {
    atMentionedText = `@${relativePath} `
  }
  const cursorChar = input[cursorOffset - 1] ?? ' '
  if (!/\s/.test(cursorChar)) {
    atMentionedText = ` ${atMentionedText}`
  }
  return atMentionedText
}

export type ExternalEditorOutcome =
  | { kind: 'ok'; content: string | null; error?: string }
  | { kind: 'error'; message: string; error?: Error }

export async function editPromptExternally(
  input: string,
  pastedContents: Record<number, PastedContent>,
): Promise<ExternalEditorOutcome> {
  try {
    // Pass pastedContents to expand collapsed text references
    const result = await editPromptInEditor(input, pastedContents)
    return { kind: 'ok', content: result.content, error: result.error }
  } catch (err) {
    return {
      kind: 'error',
      message: `External editor failed: ${errorMessage(err)}`,
      error: err instanceof Error ? err : undefined,
    }
  }
}

export function hasEditableQueuedCommands(
  queuedCommands: readonly QueuedCommand[],
): boolean {
  return queuedCommands.some(isQueuedCommandEditable)
}

export type PromptSubmitPlan =
  | { kind: 'ignore' }
  | { kind: 'speculation'; suggestionText: string }
  | {
      kind: 'blocked-suggestions'
      count: number
      acceptedSuggestion: boolean
    }
  | {
      kind: 'submit'
      inputParam: string
      acceptedSuggestion: boolean
      logOutcome: boolean
    }

export function planPromptSubmit({
  inputParam,
  isSubmittingSlashCommand,
  footerSelection,
  footerItems,
  viewSelectionMode,
  viewingAgentTaskId,
  pastedContents,
  promptSuggestionState,
  speculationStatus,
  suggestions,
}: {
  inputParam: string
  isSubmittingSlashCommand: boolean
  footerSelection: FooterItem | null
  footerItems: FooterItem[]
  viewSelectionMode: string | undefined
  viewingAgentTaskId: string | undefined
  pastedContents: Record<number, PastedContent>
  promptSuggestionState: {
    text: string | null
    shownAt: number
  }
  speculationStatus: string
  suggestions: ReadonlyArray<{ description?: string }>
}): PromptSubmitPlan {
  inputParam = inputParam.trimEnd()

  // Don't submit if a footer indicator is being opened. Read fresh from
  // store — footer:openSelected calls selectFooterItem(null) then onSubmit
  // in the same tick, and the closure value hasn't updated yet. Apply the
  // same "still visible?" derivation as footerItemSelected so a stale
  // selection (pill disappeared) doesn't swallow Enter.
  if (footerSelection && footerItems.includes(footerSelection)) {
    return { kind: 'ignore' }
  }

  // Enter in selection modes confirms selection
  // (useBackgroundTaskNavigation, wired via the prompt container's
  // onKeyDown). That handler only preventDefault()s — consumption
  // would also drop the Tab-default logic — so this submit still
  // runs after it; without this guard Enter would double-fire and
  // auto-submit the suggestion.
  if (viewSelectionMode === 'selecting-agent') {
    return { kind: 'ignore' }
  }

  const hasImages = Object.values(pastedContents).some(c => c.type === 'image')

  // If input is empty OR matches the suggestion, submit it
  // But if there are images attached, don't auto-accept the suggestion -
  // the user wants to submit just the image(s).
  // Only in main view — promptSuggestion is main-session context only.
  const suggestionText = promptSuggestionState.text
  const inputMatchesSuggestion =
    inputParam.trim() === '' || inputParam === suggestionText
  let acceptedSuggestion = false
  if (
    inputMatchesSuggestion &&
    suggestionText &&
    !hasImages &&
    !viewingAgentTaskId
  ) {
    // If speculation is active, inject messages immediately as they stream
    if (speculationStatus === 'active') {
      return { kind: 'speculation', suggestionText }
    }

    if (promptSuggestionState.shownAt > 0) {
      acceptedSuggestion = true
      inputParam = suggestionText
    }
  }

  // Allow submission if there are images attached, even without text
  if (inputParam.trim() === '' && !hasImages) {
    return { kind: 'ignore' }
  }

  // For directory suggestions, allow submission (Tab is used for completion)
  const hasDirectorySuggestions =
    suggestions.length > 0 &&
    suggestions.every(s => s.description === 'directory')

  if (
    suggestions.length > 0 &&
    !isSubmittingSlashCommand &&
    !hasDirectorySuggestions
  ) {
    return {
      kind: 'blocked-suggestions',
      count: suggestions.length,
      acceptedSuggestion,
    }
  }

  const logOutcome = Boolean(
    promptSuggestionState.text && promptSuggestionState.shownAt > 0,
  )

  return { kind: 'submit', inputParam, acceptedSuggestion, logOutcome }
}

export function logBlockedSubmitBySuggestions(count: number): void {
  logForDebugging(
    `[onSubmit] early return: suggestions showing (count=${count})`,
  )
}

export function isPromptSuggestionVisible({
  mode,
  suggestionsCount,
  promptSuggestion,
  viewingAgentTaskId,
}: {
  mode: PromptInputMode
  suggestionsCount: number
  promptSuggestion: string | null | undefined
  viewingAgentTaskId: string | undefined
}): boolean {
  return Boolean(
    mode === 'prompt' &&
    suggestionsCount === 0 &&
    promptSuggestion &&
    !viewingAgentTaskId,
  )
}

export function shouldLogSuppressedSuggestion({
  promptSuggestionState,
  promptSuggestion,
  viewingAgentTaskId,
}: {
  promptSuggestionState: { text: string | null; shownAt: number }
  promptSuggestion: unknown
  viewingAgentTaskId: string | undefined
}): boolean {
  return Boolean(
    promptSuggestionState.text &&
    !promptSuggestion &&
    promptSuggestionState.shownAt === 0 &&
    !viewingAgentTaskId,
  )
}

export function createEmptyPromptSuggestionState() {
  return {
    text: null,
    promptId: null,
    shownAt: 0,
    acceptedAt: 0,
    generationRequestId: null,
  }
}

export function getFastModeDisplayState(
  isFastMode: boolean | null | undefined,
): {
  fastModeCooldown: boolean
  showFastIcon: boolean
} {
  const fastModeCooldown = isFastModeCooldown()
  return {
    fastModeCooldown,
    showFastIcon: Boolean(
      isFastMode && (isFastModeAvailable() || fastModeCooldown),
    ),
  }
}

export function shouldShowFastModeNotice({
  isFastMode,
  model,
}: {
  isFastMode: boolean | null | undefined
  model: string | null
}): boolean {
  return Boolean(
    isFastMode && isFastModeSupportedByModel(model) && isFastModeAvailable(),
  )
}

export function getPromptEffortNotificationText(
  briefOwnsGap: boolean,
  model: string,
): string | undefined {
  // Show effort notification on startup and when effort changes.
  // Suppressed in brief/assistant mode — the value reflects the local
  // client's effort, not the connected agent's.
  return briefOwnsGap ? undefined : getEffortNotificationText(model)
}

export function buildPromptBorderText(
  showFastIcon: boolean,
  showFastIconHint: boolean,
  fastModeCooldown: boolean,
):
  | {
      content: string
      position: 'top'
      align: 'end'
      offset: number
    }
  | undefined {
  if (!showFastIcon) return undefined
  const fastSeg = showFastIconHint
    ? `${getFastIconString(true, fastModeCooldown)} ${chalk.dim('/fast')}`
    : getFastIconString(true, fastModeCooldown)
  return {
    content: ` ${fastSeg} `,
    position: 'top',
    align: 'end',
    offset: 0,
  }
}

export function getPromptBorderColor(mode: PromptInputMode): keyof Theme {
  const modeColors: Record<string, keyof Theme> = {
    bash: 'bashBorder',
  }

  if (modeColors[mode]) {
    return modeColors[mode]!
  }

  return 'promptBorder'
}

export function planModelSelection(
  prev: { fastMode?: boolean | null },
  model: string | null,
): {
  next: {
    mainLoopModel: string | null
    mainLoopModelForSession: null
    fastMode: boolean
  }
  wasFastModeDisabled: boolean
  effectiveFastMode: boolean
} {
  // Fast mode follows the model: re-init from the new model entry's
  // per-model toggle (off unless that model supports it and opts in).
  const nextFastMode = getInitialFastModeSetting(model)
  const wasFastModeDisabled = Boolean(prev.fastMode) && !nextFastMode
  return {
    next: {
      mainLoopModel: model,
      mainLoopModelForSession: null,
      fastMode: nextFastMode,
    },
    wasFastModeDisabled,
    effectiveFastMode: nextFastMode,
  }
}

export function buildModelSwitchedMessage({
  model,
  effectiveFastMode,
  wasFastModeDisabled,
}: {
  model: string | null
  effectiveFastMode: boolean
  wasFastModeDisabled: boolean
}): string {
  let message = `Model set to ${modelDisplayString(model)}`
  if (isBilledAsExtraUsage(model, effectiveFastMode)) {
    message += ' · Billed as extra usage'
  }
  if (wasFastModeDisabled) {
    message += ' · Fast mode OFF'
  }
  return message
}

export function buildThinkingEnabledUpdate(enabled: boolean): {
  thinkingEnabled: boolean
} {
  return { thinkingEnabled: enabled }
}

export function hasAssistantMessage(
  messages: Message[],
  transcriptFacts: { hasAssistantMessage: boolean } | undefined,
): boolean {
  return (
    transcriptFacts?.hasAssistantMessage ??
    messages.some(m => m.type === 'assistant')
  )
}

export function getDisplayedPromptValue({
  isSearchingHistory,
  historyMatch,
  input,
}: {
  isSearchingHistory: boolean
  historyMatch: string | { display: string } | null | undefined
  input: string
}): string {
  return isSearchingHistory && historyMatch
    ? getValueFromInput(
        typeof historyMatch === 'string' ? historyMatch : historyMatch.display,
      )
    : input
}

export function getHistorySelectedValue(
  historyMatch: string | { display: string } | null | undefined,
): string | undefined {
  return historyMatch
    ? getValueFromInput(
        typeof historyMatch === 'string' ? historyMatch : historyMatch.display,
      )
    : undefined
}
