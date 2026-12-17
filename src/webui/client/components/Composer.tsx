import { useEffect, useMemo, useRef, useState } from 'react'
import type { WebSlashCommand } from '../../protocol/attachSchemas.js'
import {
  imageFilesFrom,
  releaseImagePreview,
  type PendingImage,
} from '../imageUpload.js'
import {
  applyComposerSuggestion,
  buildSubmitImages,
  canSendComposer,
  completionToken,
  getComposerSuggestions,
  MAX_IMAGES,
  prepareComposerImages,
  type SubmitImage,
  type Suggestion,
} from '../composerModel.js'

export { completionToken } from '../composerModel.js'
export type { SubmitImage } from '../composerModel.js'

/**
 * The prompt editor.
 *
 * Autocomplete for slash commands and `@` file mentions, triggered wherever
 * the caret sits inside such a token — a command named mid-sentence completes
 * just like one at the start. A slash only opens completion at a word
 * boundary (start of input or after whitespace), so paths like `src/utils`
 * never trigger it. The file list comes from what the transcript has already
 * touched: the browser has no filesystem access, and asking the session to
 * walk the tree on every keystroke would be a poor trade for a phone on a
 * tunnel.
 */
export function Composer({
  busy,
  knownPaths,
  commands,
  onSubmit,
  onInterrupt,
}: {
  busy: boolean
  knownPaths: string[]
  commands: WebSlashCommand[]
  onSubmit(
    text: string,
    delivery: 'next' | 'interrupt',
    images: SubmitImage[],
  ): void
  onInterrupt(): void
}): React.ReactElement {
  const [value, setValue] = useState('')
  // The caret, not the end of the input, decides where the token is: the
  // user may complete mid-message or move the caret back before typing.
  const [cursor, setCursor] = useState(0)
  const [selected, setSelected] = useState(0)
  const [images, setImages] = useState<PendingImage[]>([])
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // The caret a completed token should land on, applied after React pushes
  // the new value (setSelectionRange against the old value snaps back).
  const pendingSelection = useRef<number | null>(null)

  const token = useMemo(() => completionToken(value, cursor), [value, cursor])

  const suggestions = useMemo<Suggestion[]>(
    () => getComposerSuggestions(token, commands, knownPaths),
    [token, knownPaths, commands],
  )

  useEffect(() => {
    if (pendingSelection.current !== null && inputRef.current) {
      const pos = pendingSelection.current
      pendingSelection.current = null
      inputRef.current.setSelectionRange(pos, pos)
    }
  }, [value])

  function accept(suggestion: Suggestion): void {
    const next = applyComposerSuggestion(value, cursor, token, suggestion)
    pendingSelection.current = next.cursor
    setValue(next.value)
    setCursor(next.cursor)
    setSelected(0)
    inputRef.current?.focus()
  }

  async function addFiles(files: File[]): Promise<void> {
    if (!files.length) return
    setError('')
    const prepared = await prepareComposerImages(files, images.length)
    if (prepared.images.length) {
      setImages(current => [...current, ...prepared.images])
    }
    if (prepared.error) setError(prepared.error)
  }

  function removeImage(id: string): void {
    setImages(current => {
      const image = current.find(candidate => candidate.id === id)
      if (image) releaseImagePreview(image)
      return current.filter(candidate => candidate.id !== id)
    })
  }

  function submit(delivery: 'next' | 'interrupt'): void {
    const text = value.trim()
    if (!text && !images.length) return
    onSubmit(text, delivery, buildSubmitImages(images))
    for (const image of images) releaseImagePreview(image)
    setImages([])
    setValue('')
    setCursor(0)
    setSelected(0)
    setError('')
  }

  const canSend = canSendComposer(value, images.length)

  return (
    <div className="composer">
      {suggestions.length ? (
        <ul className="composer__suggestions">
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.value}>
              <button
                type="button"
                className={index === selected ? 'is-selected' : ''}
                onMouseDown={event => {
                  event.preventDefault()
                  accept(suggestion)
                }}
              >
                <span className="composer__suggestion-name">
                  {suggestion.value}
                </span>
                {suggestion.hint ? (
                  <span className="composer__suggestion-hint">
                    {suggestion.hint}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {images.length ? (
        <ul className="composer__attachments">
          {images.map(image => (
            <li key={image.id} className="attachment">
              <img src={image.previewUrl} alt={image.name} />
              <button
                type="button"
                className="attachment__remove"
                aria-label={`Remove ${image.name}`}
                onClick={() => removeImage(image.id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? <p className="composer__error">{error}</p> : null}

      <div className="composer__row">
        <textarea
          ref={inputRef}
          className="composer__input"
          value={value}
          rows={1}
          placeholder="Message, or / for a command"
          onChange={event => {
            setValue(event.target.value)
            setCursor(event.target.selectionStart ?? event.target.value.length)
          }}
          onSelect={event => setCursor(event.currentTarget.selectionStart)}
          onClick={event => setCursor(event.currentTarget.selectionStart)}
          onPaste={event => {
            const files = imageFilesFrom(event.clipboardData.items)
            if (!files.length) return
            event.preventDefault()
            void addFiles(files)
          }}
          onKeyDown={event => {
            if (suggestions.length) {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setSelected(s => (s + 1) % suggestions.length)
                return
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setSelected(
                  s => (s - 1 + suggestions.length) % suggestions.length,
                )
                return
              }
              if (event.key === 'Tab' || (event.key === 'Enter' && token)) {
                event.preventDefault()
                accept(suggestions[selected]!)
                return
              }
            }
            if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
              // Shift+Enter is a newline, as it is in every other chat input.
              // Steering and stopping are the two buttons below.
              if (event.altKey || event.shiftKey) return
              event.preventDefault()
              submit('next')
            }
          }}
        />
      </div>

      <div className="composer__actions">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="composer__file"
          onChange={event => {
            void addFiles(imageFilesFrom(event.target.files ?? []))
            // Lets the same file be picked twice in a row.
            event.target.value = ''
          }}
        />
        <button
          type="button"
          className="btn btn--attach"
          onClick={() => fileRef.current?.click()}
          disabled={images.length >= MAX_IMAGES}
        >
          + image
        </button>
        <span className="composer__spacer" />
        {/* Send always queues. Stop is the only thing that ends a running
            turn, which is what makes both safe to press by thumb. */}
        <button
          type="button"
          className="btn btn--send"
          onClick={() => submit('next')}
          disabled={!canSend}
        >
          send
        </button>
        {busy ? (
          <button type="button" className="btn btn--stop" onClick={onInterrupt}>
            stop
          </button>
        ) : null}
      </div>
    </div>
  )
}
