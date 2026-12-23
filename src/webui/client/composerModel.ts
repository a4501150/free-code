import type { WebSlashCommand } from '../protocol/attachSchemas.js'
import { prepareImage, type PendingImage } from './imageUpload.js'

/** Mirrors `MAX_SUBMIT_IMAGES`, which the host enforces. */
export const MAX_IMAGES = 4

export type Suggestion = { value: string; hint?: string }

/** Narrower than a plain string, so it satisfies the protocol's media enum. */
export type SubmitImage = {
  mediaType: PendingImage['mediaType']
  data: string
}

/**
 * The completion token the caret sits in, or '' — matched against the text
 * before the caret, so a token anywhere in the message (with the caret on
 * it) completes. A `/` or `@` only opens completion at a word boundary:
 * paths like `src/utils` and emails like `a@b` are not tokens.
 */
export function completionToken(value: string, cursor: number): string {
  const match = /(?:^|\s)(\/[^\s]*)$|(?:^|\s)(@[^\s]*)$/i.exec(
    value.slice(0, cursor),
  )
  return match ? (match[1] ?? match[2] ?? '') : ''
}

export function getComposerSuggestions(
  token: string,
  commands: WebSlashCommand[],
  knownPaths: string[],
): Suggestion[] {
  if (token.startsWith('/')) {
    const query = token.toLowerCase()
    return commands
      .filter(c => `/${c.name}`.toLowerCase().startsWith(query))
      .slice(0, 12)
      .map(command => ({
        value: `/${command.name}`,
        hint: command.description,
      }))
  }
  if (token.startsWith('@')) {
    const needle = token.slice(1).toLowerCase()
    return knownPaths
      .filter(path => path.toLowerCase().includes(needle))
      .slice(0, 8)
      .map(path => ({ value: `@${path}` }))
  }
  return []
}

export function applyComposerSuggestion(
  value: string,
  cursor: number,
  token: string,
  suggestion: Suggestion,
): { value: string; cursor: number } {
  const start = cursor - token.length
  const nextCursor = start + suggestion.value.length + 1
  return {
    value: value.slice(0, start) + suggestion.value + ' ' + value.slice(cursor),
    cursor: nextCursor,
  }
}

export function canSendComposer(value: string, imageCount: number): boolean {
  return Boolean(value.trim()) || imageCount > 0
}

export function buildSubmitImages(images: PendingImage[]): SubmitImage[] {
  return images.map(image => ({
    mediaType: image.mediaType,
    data: image.data,
  }))
}

export type PreparedComposerImages = {
  images: PendingImage[]
  error: string
}

export async function prepareComposerImages(
  files: File[],
  existingCount: number,
): Promise<PreparedComposerImages> {
  if (!files.length) return { images: [], error: '' }
  const room = MAX_IMAGES - existingCount
  if (room <= 0) {
    return { images: [], error: `${MAX_IMAGES} images is the limit` }
  }
  const images: PendingImage[] = []
  let error = ''
  for (const file of files.slice(0, room)) {
    try {
      images.push(await prepareImage(file))
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
  }
  if (files.length > room) error = `${MAX_IMAGES} images is the limit`
  return { images, error }
}
