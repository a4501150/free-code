import { mkdir, writeFile } from 'fs/promises'
import { marked, type Tokens } from 'marked'
import { tmpdir } from 'os'
import { join } from 'path'
import { setClipboard } from '../../ink/termio/osc.js'
import type { AssistantMessage, Message } from '../../types/message.js'
import { extractTextContent, stripPromptXMLTags } from '../../utils/messages.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'
import { countCharInString } from '../../utils/stringUtils.js'

const COPY_DIR = join(tmpdir(), 'claude')
export const RESPONSE_FILENAME = 'response.md'
const MAX_LOOKBACK = 20

export type CodeBlock = {
  code: string
  lang: string | undefined
}

export function extractCodeBlocks(markdown: string): CodeBlock[] {
  const tokens = marked.lexer(stripPromptXMLTags(markdown))
  const blocks: CodeBlock[] = []
  for (const token of tokens) {
    if (token.type === 'code') {
      const codeToken = token as Tokens.Code
      blocks.push({ code: codeToken.text, lang: codeToken.lang })
    }
  }
  return blocks
}

/**
 * Walk messages newest-first, returning text from assistant messages that
 * actually said something (skips tool-use-only turns and API errors).
 * Index 0 = latest, 1 = second-to-latest, etc. Caps at MAX_LOOKBACK.
 */
export function collectRecentAssistantTexts(messages: Message[]): string[] {
  const texts: string[] = []
  for (
    let i = messages.length - 1;
    i >= 0 && texts.length < MAX_LOOKBACK;
    i--
  ) {
    const msg = messages[i]
    if (msg?.type !== 'assistant' || msg.isApiErrorMessage) continue
    const content = (msg as AssistantMessage).message.content
    if (!Array.isArray(content)) continue
    const text = extractTextContent(content, '\n\n')
    if (text) texts.push(text)
  }
  return texts
}

export function fileExtension(lang: string | undefined): string {
  if (lang) {
    // Sanitize to prevent path traversal (e.g. ```../../etc/passwd)
    // Language identifiers are alphanumeric: python, tsx, jsonc, etc.
    const sanitized = lang.replace(/[^a-zA-Z0-9]/g, '')
    if (sanitized && sanitized !== 'plaintext') {
      return `.${sanitized}`
    }
  }
  return '.txt'
}

export async function writeToFile(
  text: string,
  filename: string,
): Promise<string> {
  const filePath = join(COPY_DIR, filename)
  await mkdir(COPY_DIR, { recursive: true })
  await writeFile(filePath, text, 'utf-8')
  return filePath
}

export async function copyOrWriteToFile(
  text: string,
  filename: string,
): Promise<string> {
  const raw = await setClipboard(text)
  if (raw) process.stdout.write(raw)
  const lineCount = countCharInString(text, '\n') + 1
  const charCount = text.length
  // Also write to a temp file — clipboard paths are best-effort (OSC 52 needs
  // terminal support), so the file provides a reliable fallback.
  try {
    const filePath = await writeToFile(text, filename)
    return `Copied to clipboard (${charCount} characters, ${lineCount} lines)\nAlso written to ${filePath}`
  } catch {
    return `Copied to clipboard (${charCount} characters, ${lineCount} lines)`
  }
}

export type CopySelection = number | 'full' | 'always'

export function getCopySelectionContent(
  selection: CopySelection,
  fullText: string,
  codeBlocks: CodeBlock[],
): { text: string; filename: string; blockIndex?: number } {
  if (selection === 'full' || selection === 'always') {
    return { text: fullText, filename: RESPONSE_FILENAME }
  }
  const block = codeBlocks[selection]!
  return {
    text: block.code,
    filename: `copy${fileExtension(block.lang)}`,
    blockIndex: selection,
  }
}

export function isCopyFullResponseEnabled(): boolean {
  return getInitialSettings().copyFullResponse ?? false
}

export function saveCopyFullResponsePreference(): void {
  if (!isCopyFullResponseEnabled()) {
    updateSettingsForSource('userSettings', { copyFullResponse: true })
  }
}

export type CopyRequestResolution =
  | { ok: true; text: string; codeBlocks: CodeBlock[]; age: number }
  | { ok: false; message: string }

export function resolveCopyRequest(
  messages: Message[],
  args: string | undefined,
): CopyRequestResolution {
  const texts = collectRecentAssistantTexts(messages)

  if (texts.length === 0) {
    return { ok: false, message: 'No assistant message to copy' }
  }

  // /copy N reaches back N-1 messages (1 = latest, 2 = second-to-latest, ...)
  let age = 0
  const arg = args?.trim()
  if (arg) {
    const n = Number(arg)
    if (!Number.isInteger(n) || n < 1) {
      return {
        ok: false,
        message: `Usage: /copy [N] where N is 1 (latest), 2, 3, \u2026 Got: ${arg}`,
      }
    }
    if (n > texts.length) {
      return {
        ok: false,
        message: `Only ${texts.length} assistant ${texts.length === 1 ? 'message' : 'messages'} available to copy`,
      }
    }
    age = n - 1
  }

  const text = texts[age]!
  return { ok: true, text, codeBlocks: extractCodeBlocks(text), age }
}
