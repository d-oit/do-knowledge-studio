'use client'

import { ArrowDown, ArrowUp } from 'lucide-react'
import type { LibrarySortDir, LibrarySortField } from '@/lib/studio/library-ordering'
import { cn } from '@/lib/utils'
import { translate as libraryT } from '@/lib/i18n/messages/library'

/** Sort options offered while a search query is active — relevance is the default. */
export type SearchSortField = 'relevance' | LibrarySortField

/**
 * Visible field names used in the selector options and the order
 * announcement. Maps rather than Records: the keys arrive as variables and
 * Codacy's object-injection rule rejects variable-key Record lookups.
 */
const FIELD_LABEL = new Map<LibrarySortField, string>([
  ['name', libraryT('library.sort.fieldName')],
  ['created', libraryT('library.sort.fieldCreated')],
  ['updated', libraryT('library.sort.fieldUpdated')],
])

/** Direction words used in the active-order announcement. */
const DIR_LABEL = new Map<LibrarySortDir, string>([
  ['asc', libraryT('library.sort.dirAsc')],
  ['desc', libraryT('library.sort.dirDesc')],
])

const SELECT_CLASS =
  'rounded-md border border-border bg-background px-2.5 py-2 text-label-lg font-medium text-ink-soft transition-colors focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30'
const DIRECTION_CLASS =
  'flex min-h-touch min-w-touch items-center justify-center gap-1 rounded-md border border-border bg-background px-2.5 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 focus-ring'

/**
 * Library sort controls (#1337): the field selector plus the direction toggle.
 *
 * While a search query is active the selector gains an explicit Relevance
 * option (highest first) independent of the browse preferences, and field
 * choices sort the returned matches. The direction toggle's accessible name
 * announces what activation will do; while relevance ordering is active the
 * toggle is inert and says so. A polite status region announces the order that
 * is currently in effect.
 */
export const LibrarySortControls = ({
  queryActive,
  searchField,
  onSearchFieldChange,
  browseField,
  onBrowseFieldChange,
  sortDir,
  onToggleSortDir,
}: {
  queryActive: boolean
  searchField: SearchSortField
  onSearchFieldChange: (field: SearchSortField) => void
  browseField: LibrarySortField
  onBrowseFieldChange: (field: LibrarySortField) => void
  sortDir: LibrarySortDir
  onToggleSortDir: () => void
}) => {
  const value = queryActive ? searchField : browseField
  const relevanceActive = queryActive && searchField === 'relevance'
  // Only used for non-relevance statuses: with an active query the field is
  // the chosen search field, otherwise the browse preference.
  const effectiveField: LibrarySortField =
    queryActive && searchField !== 'relevance' ? searchField : browseField
  const directionLabel = relevanceActive
    ? libraryT('library.sort.relevanceDirectionNote')
    : sortDir === 'asc'
      ? libraryT('library.sort.toDescending')
      : libraryT('library.sort.toAscending')
  const statusMessage = relevanceActive
    ? libraryT('library.sort.statusRelevance')
    : libraryT(
        'library.sort.statusField',
        FIELD_LABEL.get(effectiveField) ?? '',
        DIR_LABEL.get(sortDir) ?? '',
      )

  return (
    <>
      <select
        value={value}
        onChange={(e) => {
          const next = e.target.value as SearchSortField
          if (queryActive) onSearchFieldChange(next)
          // Without a query the relevance option is not rendered, so the
          // change event can only carry a browse field.
          else onBrowseFieldChange(next as LibrarySortField)
        }}
        aria-label={libraryT('library.sort.ariaLabel')}
        className={SELECT_CLASS}
      >
        {queryActive && (
          <option value="relevance">{libraryT('library.sort.optionRelevance')}</option>
        )}
        <option value="updated">{libraryT('library.sort.optionUpdated')}</option>
        <option value="created">{libraryT('library.sort.optionCreated')}</option>
        <option value="name">{libraryT('library.sort.optionName')}</option>
      </select>

      <button
        onClick={onToggleSortDir}
        disabled={relevanceActive}
        className={cn(DIRECTION_CLASS, relevanceActive && 'cursor-not-allowed opacity-50')}
        aria-label={directionLabel}
        title={directionLabel}
      >
        {sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
      </button>

      <p className="sr-only" role="status">
        {statusMessage}
      </p>
    </>
  )
}
