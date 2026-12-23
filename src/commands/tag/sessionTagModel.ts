import chalk from 'chalk'
import type { UUID } from 'crypto'
import { getSessionId } from '../../bootstrap/state.js'
import { recursivelySanitizeUnicode } from '../../utils/sanitization.js'
import {
  getCurrentSessionTag,
  getTranscriptPath,
  saveTag,
} from '../../utils/sessionStorage.js'

export function normalizeSessionTag(tagName: string): string {
  // Sanitize unicode to prevent hidden character attacks and normalize
  return recursivelySanitizeUnicode(tagName).trim()
}

export type TagTogglePlan =
  | { kind: 'error'; message: string }
  | { kind: 'confirm-remove'; sessionId: UUID; normalizedTag: string }
  | { kind: 'apply'; sessionId: UUID; normalizedTag: string }

export function planSessionTagToggle(tagName: string): TagTogglePlan {
  const id = getSessionId() as UUID
  const normalizedTag = normalizeSessionTag(tagName)

  if (!id) {
    return { kind: 'error', message: 'No active session to tag' }
  }

  if (!normalizedTag) {
    return { kind: 'error', message: 'Tag name cannot be empty' }
  }

  const currentTag = getCurrentSessionTag(id)
  if (currentTag === normalizedTag) {
    return { kind: 'confirm-remove', sessionId: id, normalizedTag }
  }

  return { kind: 'apply', sessionId: id, normalizedTag }
}

export async function applySessionTag(
  sessionId: UUID,
  normalizedTag: string,
): Promise<string> {
  const fullPath = getTranscriptPath()
  await saveTag(sessionId, normalizedTag, fullPath)
  return `Tagged session with ${chalk.cyan(`#${normalizedTag}`)}`
}

export async function removeSessionTag(
  sessionId: UUID,
  normalizedTag: string,
): Promise<string> {
  const fullPath = getTranscriptPath()
  await saveTag(sessionId, '', fullPath)
  return `Removed tag ${chalk.cyan(`#${normalizedTag}`)}`
}
