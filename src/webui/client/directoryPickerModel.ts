import type { DirectoryListing } from '../gateway/directories.js'

export const DEBOUNCE_MS = 180

/** The path to type to browse into `path`. */
export function intoDirectory(path: string): string {
  return path.endsWith('/') || path.endsWith('\\') ? path : path + '/'
}

export type DirectoryRow = { label: string; path: string; note: string }

export function buildDirectoryRows(
  listing: DirectoryListing | null,
): DirectoryRow[] {
  if (!listing) return []
  const parent: DirectoryRow[] = listing.parent
    ? [{ label: '..', path: listing.parent, note: 'up' }]
    : []
  return [
    ...parent,
    ...listing.entries.map(entry => ({
      label: entry.name,
      path: entry.path,
      note: '',
    })),
  ]
}

export function getDirectoryPickerStatus({
  error,
  loading,
  listing,
  hasEntries,
}: {
  error: string
  loading: boolean
  listing: DirectoryListing | null
  hasEntries: boolean
}): string {
  return error
    ? error
    : loading
      ? 'reading…'
      : listing?.truncated
        ? 'too many to show. Type more of the name.'
        : listing && !hasEntries
          ? 'nothing to open in here'
          : ''
}

export function canAdoptHomeListing(
  listing: DirectoryListing | null,
  value: string,
  alreadyAdopted: boolean,
): boolean {
  return !alreadyAdopted && !!listing && !value.trim()
}
