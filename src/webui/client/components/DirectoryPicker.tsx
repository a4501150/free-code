import { useEffect, useRef, useState } from 'react'
import {
  buildDirectoryRows,
  canAdoptHomeListing,
  getDirectoryPickerStatus,
  intoDirectory,
  type DirectoryRow as Row,
} from '../directoryPickerModel.js'
import { useDirectoryListing } from '../hooks/useDirectoryListing.js'

export { intoDirectory } from '../directoryPickerModel.js'

function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: coarse)').matches
  )
}

/**
 * The host filesystem, one directory at a time.
 *
 * The browser cannot read a disk, so every row comes from the gateway. A click
 * writes the row's absolute path back into the field, which lists that
 * directory in turn, so repeated clicks walk down the tree.
 *
 * Nothing is selected when a listing arrives. Enter has to keep starting the
 * session for someone who typed a path and never looked at the list.
 */
export function DirectoryPicker({
  value,
  onChange,
  disabled,
  afterInput,
}: {
  value: string
  onChange(next: string): void
  disabled: boolean
  afterInput?: React.ReactNode
}): React.ReactElement {
  const [showHidden, setShowHidden] = useState(true)
  const { listing, error, loading } = useDirectoryListing(value, showHidden)
  const [selected, setSelected] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)
  const adopted = useRef(false)
  const caretToEnd = useRef(false)
  const listRef = useRef<HTMLUListElement>(null)

  // A phone must not raise its keyboard before the user taps the field; on a
  // desktop the form is typed into immediately.
  useEffect(() => {
    if (!isCoarsePointer()) inputRef.current?.focus()
  }, [])

  useEffect(() => {
    setSelected(-1)
  }, [value, showHidden])

  // With an empty field the gateway falls back to the home directory. Adopt it
  // once, so the field names the directory the rows came from. Only once: a
  // field the user clears on purpose must stay clear for them to type into.
  useEffect(() => {
    if (!canAdoptHomeListing(listing, value, adopted.current) || !listing) {
      return
    }
    adopted.current = true
    onChange(intoDirectory(listing.base))
  }, [value, listing, onChange])

  // The rows are replaced in place, and the browser keeps the old offset. It
  // would hide the ".." row on the way into a long directory.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [listing])

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  // After a row is taken, not during: the field still holds the old path until
  // React re-renders. A path outgrows the rail quickly, and the tail is the end
  // that just changed, so show that end. Moving the caret alone does not scroll
  // a field whose value was replaced under an already-focused element.
  useEffect(() => {
    if (!caretToEnd.current) return
    caretToEnd.current = false
    const input = inputRef.current
    if (!input) return
    input.setSelectionRange(input.value.length, input.value.length)
    input.scrollLeft = input.scrollWidth
  }, [value])

  const rows = buildDirectoryRows(listing)
  const firstEntry = listing?.parent ? 1 : 0
  const hasEntries = (listing?.entries.length ?? 0) > 0

  function accept(row: Row, keepFocus: boolean): void {
    onChange(intoDirectory(row.path))
    // The tail is the part that just changed, so show it whether the field
    // keeps focus (desktop) or drops it with the keyboard (touch).
    caretToEnd.current = true
    if (keepFocus) inputRef.current?.focus()
    else inputRef.current?.blur()
  }

  function onKeyDown(event: React.KeyboardEvent): void {
    if (!rows.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelected(current => Math.min(current + 1, rows.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelected(current => (current <= 0 ? -1 : current - 1))
      return
    }
    if (event.key === 'Tab' && !event.shiftKey) {
      // Completing the first real name, the way a shell would. The parent row
      // is never what Tab means.
      const row =
        selected >= 0 ? rows[selected] : hasEntries && rows[firstEntry]
      if (!row) return
      event.preventDefault()
      accept(row, true)
      return
    }
    if (event.key === 'Enter' && selected >= 0) {
      event.preventDefault()
      accept(rows[selected]!, true)
      return
    }
    if (event.key === 'Escape' && selected >= 0) {
      event.preventDefault()
      setSelected(-1)
    }
  }

  const status = getDirectoryPickerStatus({
    error,
    loading,
    listing,
    hasEntries,
  })

  return (
    <div className="rail__browse">
      <input
        ref={inputRef}
        className="rail__cwd"
        value={value}
        disabled={disabled}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        enterKeyHint="go"
        aria-label="Working directory"
        placeholder="/path/on/the/host"
        onChange={event => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />

      {afterInput}

      {rows.length ? (
        <ul className="rail__dirs" ref={listRef}>
          {rows.map((row, index) => (
            <li key={row.path}>
              <button
                ref={index === selected ? selectedRef : null}
                type="button"
                className={index === selected ? 'is-selected' : ''}
                onMouseDown={event => {
                  // On a pointer device keep the field focused so the caret is
                  // not lost. A touch tap takes the click path below and lets
                  // the keyboard drop instead.
                  if (!isCoarsePointer()) event.preventDefault()
                }}
                onClick={() => accept(row, !isCoarsePointer())}
              >
                <span className="rail__dirname">{row.label}</span>
                <span className="rail__dirnote">{row.note || '/'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="rail__browsefoot">
        <button
          type="button"
          className="rail__toggle"
          aria-pressed={showHidden}
          onClick={() => setShowHidden(current => !current)}
        >
          [{showHidden ? 'x' : ' '}] hidden
        </button>
        {status ? (
          <span
            className={[
              error ? 'rail__error' : 'rail__hint',
              loading && !error ? 'is-busy' : '',
            ].join(' ')}
          >
            {status}
          </span>
        ) : null}
      </div>
    </div>
  )
}
