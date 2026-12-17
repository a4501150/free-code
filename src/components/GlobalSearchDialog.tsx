import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useRegisterOverlay } from '../context/overlayContext.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { Text } from '../ink.js'

import { truncatePathMiddle, truncateToWidth } from '../utils/format.js'
import { highlightMatch } from '../utils/highlightMatch.js'
import { FuzzyPicker } from './design-system/FuzzyPicker.js'
import { LoadingState } from './design-system/LoadingState.js'
import {
  filterSearchMatchesForQuery,
  getSearchMatchKey,
  mergeSearchMatches,
  openSearchMatchInEditor,
  readGlobalSearchPreview,
  runGlobalSearch,
  type SearchMatch,
} from './globalSearchModel.js'

export { parseRipgrepLine } from './globalSearchModel.js'

type Props = {
  onDone: () => void
  onInsert: (text: string) => void
}

type Match = SearchMatch

const VISIBLE_RESULTS = 12
const DEBOUNCE_MS = 100
const PREVIEW_CONTEXT_LINES = 4

/**
 * Global Search dialog (ctrl+shift+f / cmd+shift+f).
 * Debounced ripgrep search across the workspace.
 */
export function GlobalSearchDialog({
  onDone,
  onInsert,
}: Props): React.ReactNode {
  useRegisterOverlay('global-search')
  const { columns, rows } = useTerminalSize()
  const previewOnRight = columns >= 140
  // Chrome (title + search + matchLabel + hints + pane border + gaps) eats
  // ~14 rows. Shrink the list on short terminals so the dialog doesn't clip.
  const visibleResults = Math.min(VISIBLE_RESULTS, Math.max(4, rows - 14))

  const [matches, setMatches] = useState<Match[]>([])
  const [truncated, setTruncated] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState<Match | undefined>(undefined)
  const [preview, setPreview] = useState<{
    file: string
    line: number
    content: string
  } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
      abortRef.current?.abort()
    }
  }, [])

  // Load context lines around the focused match. AbortController prevents
  // holding ↓ from piling up reads.
  useEffect(() => {
    if (!focused) {
      setPreview(null)
      return
    }
    const controller = new AbortController()
    void readGlobalSearchPreview(
      focused,
      PREVIEW_CONTEXT_LINES,
      controller.signal,
    )
      .then(r => {
        if (controller.signal.aborted) return
        setPreview({
          file: focused.file,
          line: focused.line,
          content: r.content,
        })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setPreview({
          file: focused.file,
          line: focused.line,
          content: '(preview unavailable)',
        })
      })
    return () => controller.abort()
  }, [focused])

  const handleQueryChange = (q: string) => {
    setQuery(q)
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    abortRef.current?.abort()

    if (!q.trim()) {
      setMatches(m => (m.length ? [] : m))
      setIsSearching(false)
      setTruncated(false)
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    setIsSearching(true)
    setTruncated(false)
    // Client-filter existing results while rg walks — keeps something on
    // screen instead of flashing blank. rg results are merged in (deduped by
    // file:line) rather than replaced, so the count is monotonic within a
    // query: it only grows as rg streams, never dips to the first chunk's
    // size.
    const queryLower = q.toLowerCase()
    setMatches(m => {
      const filtered = filterSearchMatchesForQuery(m, queryLower)
      return filtered.length === m.length ? m : filtered
    })

    timeoutRef.current = setTimeout(
      (query, controller, setMatches, setTruncated, setIsSearching) => {
        let collected = 0
        void runGlobalSearch({
          query,
          controller,
          onBatch: parsed => {
            collected += parsed.length
            setMatches(prev => {
              // Append+dedupe instead of replace: prev may hold client-
              // filtered results that are valid matches for this query.
              // Replacing would drop the count to this chunk's size then
              // grow it back — visible as a flicker.
              return mergeSearchMatches(prev, parsed)
            })
          },
          onTruncated: () => {
            setTruncated(true)
            setIsSearching(false)
          },
        })
          .catch(() => {})
          // Stream closed with zero chunks — clear stale results so
          // "No matches" renders instead of the previous query's list.
          .finally(() => {
            if (controller.signal.aborted) return
            if (collected === 0) setMatches(m => (m.length ? [] : m))
            setIsSearching(false)
          })
      },
      DEBOUNCE_MS,
      q,
      controller,
      setMatches,
      setTruncated,
      setIsSearching,
    )
  }

  const listWidth = previewOnRight
    ? Math.floor((columns - 10) * 0.5)
    : columns - 8
  const maxPathWidth = Math.max(20, Math.floor(listWidth * 0.4))
  const maxTextWidth = Math.max(20, listWidth - maxPathWidth - 4)
  const previewWidth = previewOnRight
    ? Math.max(40, columns - listWidth - 14)
    : columns - 6

  const handleOpen = (m: Match) => {
    openSearchMatchInEditor(m)
    onDone()
  }

  const handleInsert = (m: Match, mention: boolean) => {
    onInsert(mention ? `@${m.file}#L${m.line} ` : `${m.file}:${m.line} `)
    onDone()
  }

  // Always pass a non-empty string so the line is reserved — prevents the
  // searchBox from bouncing when the count appears/disappears.
  const matchLabel =
    matches.length > 0
      ? `${matches.length}${truncated ? '+' : ''} matches${isSearching ? '…' : ''}`
      : ' '

  return (
    <FuzzyPicker
      title="Global Search"
      placeholder="Type to search…"
      items={matches}
      getKey={getSearchMatchKey}
      visibleCount={visibleResults}
      direction="up"
      previewPosition={previewOnRight ? 'right' : 'bottom'}
      onQueryChange={handleQueryChange}
      onFocus={setFocused}
      onSelect={handleOpen}
      onTab={{ action: 'mention', handler: m => handleInsert(m, true) }}
      onShiftTab={{
        action: 'insert path',
        handler: m => handleInsert(m, false),
      }}
      onCancel={onDone}
      emptyMessage={q =>
        isSearching ? 'Searching…' : q ? 'No matches' : 'Type to search…'
      }
      matchLabel={matchLabel}
      selectAction="open in editor"
      renderItem={(m, isFocused) => (
        <Text color={isFocused ? 'suggestion' : undefined}>
          <Text dimColor>
            {truncatePathMiddle(m.file, maxPathWidth)}:{m.line}
          </Text>{' '}
          {highlightMatch(
            truncateToWidth(m.text.trimStart(), maxTextWidth),
            query,
          )}
        </Text>
      )}
      renderPreview={m =>
        preview?.file === m.file && preview.line === m.line ? (
          <>
            <Text dimColor>
              {truncatePathMiddle(m.file, previewWidth)}:{m.line}
            </Text>
            {preview.content.split('\n').map((line, i) => (
              <Text key={i}>
                {highlightMatch(truncateToWidth(line, previewWidth), query)}
              </Text>
            ))}
          </>
        ) : (
          <LoadingState message="Loading…" dimColor />
        )
      }
    />
  )
}
