'use client'

/** Result count + Show-all toggle row under the library grid/table. */
import { ArrowUpDown } from 'lucide-react'

/** Label for the button that expands the entity list beyond the initial cap. */
const showAllLabel = (total: number): string => `Show all ${total} entities`
/** Label for the button that collapses the expanded entity list. */
const SHOW_FEWER_LABEL = 'Show fewer'

export const LibraryFooter = ({
  isCapped,
  visibleCount,
  totalCount,
  showAll,
  onToggleShowAll,
}: {
  isCapped: boolean
  visibleCount: number
  totalCount: number
  showAll: boolean
  onToggleShowAll: () => void
}) => (
  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-center gap-2 text-label text-ink-faint">
      <ArrowUpDown className="h-3 w-3" />
      {isCapped
        ? `Showing ${visibleCount} of ${totalCount} entities`
        : `Showing ${visibleCount} ${visibleCount === 1 ? 'entity' : 'entities'}`}
    </div>
    <div className="sr-only" role="status" aria-live="polite">
      {isCapped
        ? `Showing ${visibleCount} of ${totalCount} entities`
        : `Showing ${visibleCount} ${visibleCount === 1 ? 'entity' : 'entities'}`}
    </div>
    {isCapped && (
      <button
        onClick={onToggleShowAll}
        className="flex min-h-touch items-center gap-1 rounded-md border border-border bg-background px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
        aria-expanded={showAll}
      >
        {showAll ? SHOW_FEWER_LABEL : showAllLabel(totalCount)}
      </button>
    )}
  </div>
)
