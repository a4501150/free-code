import { useEffect, useState } from 'react'
import type { DirectoryListing } from '../../gateway/directories.js'
import { fetchDirectories } from '../api.js'
import { DEBOUNCE_MS } from '../directoryPickerModel.js'

export type DirectoryListingState = {
  listing: DirectoryListing | null
  error: string
  loading: boolean
}

/**
 * Debounced directory lookup through the gateway. Abandons superseded
 * requests; the cleanup marks them dead so a late answer cannot overwrite the
 * listing for a path the field no longer holds.
 */
export function useDirectoryListing(
  value: string,
  showHidden: boolean,
): DirectoryListingState {
  const [listing, setListing] = useState<DirectoryListing | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let live = true
    setLoading(true)
    const timer = setTimeout(() => {
      void fetchDirectories(value, showHidden, controller.signal)
        .then(result => {
          // The cleanup already ran, so this answer describes a path the field
          // no longer holds.
          if (!live) return
          setLoading(false)
          if (result.ok) {
            setListing(result.listing)
            setError('')
          } else {
            setListing(null)
            setError(result.error)
          }
        })
        .catch(() => {
          // An abort is the expected end of a superseded request.
          if (live) setLoading(false)
        })
    }, DEBOUNCE_MS)

    return () => {
      live = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [value, showHidden])

  return { listing, error, loading }
}
