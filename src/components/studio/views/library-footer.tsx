'use client'

/** Result count + Show-all toggle row under the library grid/table. */
import { ArrowUpDown } from 'lucide-react'
import { translate as libraryT } from '@/lib/i18n/messages/library'

/** Result-count copy shared by the visible row and its live region. */
const countLabel = (visibleCount: number, totalCount: number, isCapped: boolean): string =>
  isCapped
    ? libraryT('library.footer.showingCapped', String(visibleCount), String(totalCount))
    : libraryT('library.footer.showingCount', String(visibleCount))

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
      {countLabel(visibleCount, totalCount, isCapped)}
    </div>
    <div className="sr-only" role="status" aria-live="polite">
      {countLabel(visibleCount, totalCount, isCapped)}
    </div>
    {isCapped && (
      <button
        onClick={onToggleShowAll}
        className="flex min-h-touch items-center gap-1 rounded-md border border-border bg-background px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
        aria-expanded={showAll}
      >
        {showAll ? libraryT('library.footer.showFewer') : libraryT('library.footer.showAll', String(totalCount))}
      </button>
    )}
  </div>
)
