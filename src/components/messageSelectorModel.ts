import * as path from 'path'
import type { UUID } from 'crypto'
import type { FileHistoryState, DiffStats } from 'src/utils/fileHistory.js'
import {
  fileHistoryCanRestore,
  fileHistoryGetDiffStats,
} from 'src/utils/fileHistory.js'
import type { FileEditOutput } from 'src/tools/FileEditTool/types.js'
import type { Output as FileWriteToolOutput } from 'src/tools/FileWriteTool/FileWriteTool.js'
import { COMMAND_MESSAGE_TAG } from '../constants/xml.js'
import type { Message, UserMessage } from '../types/message.js'
import { count } from '../utils/array.js'
import { stripDisplayTags } from '../utils/displayTags.js'
import { selectableUserMessagesFilter } from '../utils/messagePredicates.js'
import {
  createUserMessage,
  extractTag,
  isEmptyMessageText,
  isToolUseResultMessage,
} from '../utils/messages.js'

export type RestoreOption =
  | 'both'
  | 'conversation'
  | 'code'
  | 'summarize'
  | 'summarize_up_to'
  | 'nevermind'

type RestoreOptionBase = {
  value: RestoreOption
  label: string
  description?: string
  dimDescription?: boolean
  disabled?: boolean
}

export type RestoreOptionDescriptor =
  | (RestoreOptionBase & { type?: 'text' })
  | (RestoreOptionBase & {
      type: 'input'
      onChange: (value: string) => void
      placeholder?: string
      initialValue?: string
      allowEmptySubmitToCancel?: boolean
      showLabelWithValue?: boolean
      labelValueSeparator?: string
    })

export function isSummarizeOption(
  option: RestoreOption | null,
): option is 'summarize' | 'summarize_up_to' {
  return option === 'summarize' || option === 'summarize_up_to'
}

export function buildMessageOptions(
  messages: Message[],
  currentUUID: UUID,
): UserMessage[] {
  return [
    ...messages.filter(selectableUserMessagesFilter),
    {
      ...createUserMessage({
        content: '',
      }),
      uuid: currentUUID,
    } as UserMessage,
  ]
}

export function getFirstVisibleIndex({
  selectedIndex,
  optionCount,
  maxVisibleMessages,
}: {
  selectedIndex: number
  optionCount: number
  maxVisibleMessages: number
}): number {
  return Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(maxVisibleMessages / 2),
      optionCount - maxVisibleMessages,
    ),
  )
}

export function getRestoreOptions(
  canRestoreCode: boolean,
  onSummarizeFromFeedbackChange: (value: string) => void,
): RestoreOptionDescriptor[] {
  const baseOptions: RestoreOptionDescriptor[] = canRestoreCode
    ? [
        { value: 'both', label: 'Restore code and conversation' },
        { value: 'conversation', label: 'Restore conversation' },
        { value: 'code', label: 'Restore code' },
      ]
    : [{ value: 'conversation', label: 'Restore conversation' }]

  const summarizeInputProps = {
    type: 'input' as const,
    placeholder: 'add context (optional)',
    initialValue: '',
    allowEmptySubmitToCancel: true,
    showLabelWithValue: true,
    labelValueSeparator: ': ',
  }
  baseOptions.push({
    value: 'summarize',
    label: 'Summarize from here',
    ...summarizeInputProps,
    onChange: onSummarizeFromFeedbackChange,
  })
  baseOptions.push({ value: 'nevermind', label: 'Never mind' })
  return baseOptions
}

export function getRestoreOptionConversationText(
  option: RestoreOption,
): string {
  switch (option) {
    case 'summarize':
      return 'Messages after this point will be summarized.'
    case 'summarize_up_to':
      return 'Preceding messages will be summarized. This and subsequent messages will remain unchanged — you will stay at the end of the conversation.'
    case 'both':
    case 'conversation':
      return 'The conversation will be forked.'
    case 'code':
    case 'nevermind':
      return 'The conversation will be unchanged.'
  }
}

export function shouldShowCodeRestore({
  canRestoreCode,
  selectedOption,
}: {
  canRestoreCode: boolean
  selectedOption: RestoreOption
}): boolean {
  return (
    canRestoreCode && (selectedOption === 'both' || selectedOption === 'code')
  )
}

export function canRestoreCodeFromStats(
  isFileHistoryEnabled: boolean,
  diffStats: DiffStats | undefined,
): boolean {
  return Boolean(
    isFileHistoryEnabled &&
    diffStats?.filesChanged &&
    diffStats.filesChanged.length > 0,
  )
}

export function hasCodeChangesToRestore(
  diffStats: DiffStats | undefined,
): boolean {
  return Boolean(diffStats?.filesChanged && diffStats.filesChanged[0])
}

export function getRestoreFileLabel(filesChanged: string[]): string {
  const numFilesChanged = filesChanged.length
  const file1 = path.basename(filesChanged[0] || '')
  if (numFilesChanged === 1) {
    return file1
  } else if (numFilesChanged === 2) {
    const file2 = path.basename(filesChanged[1] || '')
    return `${file1} and ${file2}`
  }
  return `${file1} and ${filesChanged.length - 1} other files`
}

export function getDiffFileSummaryLabel(
  filesChanged: string[] | undefined,
): string {
  const numFilesChanged = filesChanged?.length
  if (!numFilesChanged) return ''
  if (numFilesChanged === 1 && filesChanged![0]) {
    return `${path.basename(filesChanged![0])} `
  }
  return `${numFilesChanged} files changed `
}

export function getSummarizeDirection(
  option: 'summarize' | 'summarize_up_to',
): 'up_to' | 'from' {
  return option === 'summarize_up_to' ? 'up_to' : 'from'
}

export function getSummarizeFeedback({
  direction,
  summarizeUpToFeedback,
  summarizeFromFeedback,
}: {
  direction: 'up_to' | 'from'
  summarizeUpToFeedback: string
  summarizeFromFeedback: string
}): string | undefined {
  return (
    (direction === 'up_to'
      ? summarizeUpToFeedback
      : summarizeFromFeedback
    ).trim() || undefined
  )
}

export function buildRestoreErrorMessage({
  conversationError,
  codeError,
}: {
  conversationError: unknown
  codeError: unknown
}): string | undefined {
  if (conversationError && codeError) {
    return `Failed to restore the conversation and code:\n${conversationError}\n${codeError}`
  } else if (conversationError) {
    return `Failed to restore the conversation:\n${conversationError}`
  } else if (codeError) {
    return `Failed to restore the code:\n${codeError}`
  }
  return undefined
}

export type UserMessageDisplay =
  | { kind: 'empty' }
  | { kind: 'bash'; input: string }
  | { kind: 'skill'; name: string }
  | { kind: 'command'; name: string; args: string | null }
  | { kind: 'text'; text: string }

type TextBlockLike = { type: 'text'; text: string }

export function parseUserMessageDisplay(
  userMessage: UserMessage,
): UserMessageDisplay {
  const content = userMessage.message.content
  const lastBlock =
    typeof content === 'string' ? null : content[content.length - 1]
  const rawMessageText =
    typeof content === 'string'
      ? content.trim()
      : lastBlock && lastBlock.type === 'text'
        ? (lastBlock as TextBlockLike).text.trim()
        : '(no prompt)'

  // Strip display-unfriendly tags (like <ide_opened_file>) before showing in the list
  const messageText = stripDisplayTags(rawMessageText)

  if (isEmptyMessageText(messageText)) {
    return { kind: 'empty' }
  }

  if (messageText.includes('<bash-input>')) {
    const input = extractTag(messageText, 'bash-input')
    if (input) {
      return { kind: 'bash', input }
    }
  }

  if (messageText.includes(`<${COMMAND_MESSAGE_TAG}>`)) {
    const commandMessage = extractTag(messageText, COMMAND_MESSAGE_TAG)
    const args = extractTag(messageText, 'command-args')
    const isSkillFormat = extractTag(messageText, 'skill-format') === 'true'
    if (commandMessage) {
      return isSkillFormat
        ? { kind: 'skill', name: commandMessage }
        : { kind: 'command', name: commandMessage, args }
    }
  }

  return { kind: 'text', text: messageText }
}

export function computeDiffStatsBetweenMessages(
  messages: Message[],
  fromMessageId: UUID,
  toMessageId: UUID | undefined,
): DiffStats | undefined {
  const startIndex = messages.findIndex(msg => msg.uuid === fromMessageId)
  if (startIndex === -1) {
    return undefined
  }

  let endIndex = toMessageId
    ? messages.findIndex(msg => msg.uuid === toMessageId)
    : messages.length
  if (endIndex === -1) {
    endIndex = messages.length
  }

  const filesChanged: string[] = []
  let insertions = 0
  let deletions = 0

  for (let i = startIndex + 1; i < endIndex; i++) {
    const msg = messages[i]
    if (!msg || !isToolUseResultMessage(msg)) {
      continue
    }

    const result = msg.toolUseResult as FileEditOutput | FileWriteToolOutput
    if (!result || !result.filePath || !result.structuredPatch) {
      continue
    }

    if (!filesChanged.includes(result.filePath)) {
      filesChanged.push(result.filePath)
    }

    try {
      if ('type' in result && result.type === 'create') {
        insertions += result.content.split(/\r?\n/).length
      } else {
        for (const hunk of result.structuredPatch) {
          const additions = count(hunk.lines, line => line.startsWith('+'))
          const removals = count(hunk.lines, line => line.startsWith('-'))

          insertions += additions
          deletions += removals
        }
      }
    } catch {
      continue
    }
  }

  return {
    filesChanged,
    insertions,
    deletions,
  }
}

export async function loadFileHistoryMetadata({
  messageOptions,
  messages,
  currentUUID,
  fileHistory,
  isFileHistoryEnabled,
}: {
  messageOptions: UserMessage[]
  messages: Message[]
  currentUUID: UUID
  fileHistory: FileHistoryState
  isFileHistoryEnabled: boolean
}): Promise<Array<{ index: number; diffStats: DiffStats | undefined }>> {
  if (!isFileHistoryEnabled) {
    return []
  }
  const results: Array<{ index: number; diffStats: DiffStats | undefined }> = []
  for (let itemIndex = 0; itemIndex < messageOptions.length; itemIndex++) {
    const userMessage = messageOptions[itemIndex]!
    if (userMessage.uuid === currentUUID) continue
    const canRestore = fileHistoryCanRestore(fileHistory, userMessage.uuid)

    const nextUserMessage = messageOptions.at(itemIndex + 1)
    const diffStats = canRestore
      ? computeDiffStatsBetweenMessages(
          messages,
          userMessage.uuid,
          nextUserMessage?.uuid !== currentUUID
            ? nextUserMessage?.uuid
            : undefined,
        )
      : undefined
    results.push({ index: itemIndex, diffStats })
  }
  return results
}

export async function loadRestoreDiffStatsForMessage({
  fileHistory,
  messageUUID,
  isFileHistoryEnabled,
}: {
  fileHistory: FileHistoryState
  messageUUID: UUID
  isFileHistoryEnabled: boolean
}): Promise<DiffStats | undefined> {
  if (!isFileHistoryEnabled) return undefined
  return fileHistoryGetDiffStats(fileHistory, messageUUID)
}
