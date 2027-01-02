'use client'

import { useState } from 'react'
import { useStudioStore } from '@/lib/studio/store'
import { Checkbox } from '@/components/ui/checkbox'
import { ChevronDown, SlidersHorizontal, Tag, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import { buildEntityFilter, resolveActivePropertyFields } from '@/lib/studio/entity-filter-pipeline'
import type { CustomTypeDef } from '@/lib/studio/custom-types'
import type { PropertyPredicate } from '@/lib/studio/property-predicates'
import { LibraryPropertyFilters } from './library-property-filters'

/** Shared empty lists so selector fallbacks keep a stable identity. */
const NO_CUSTOM_TYPES: readonly CustomTypeDef[] = []
const NO_PREDICATES: readonly PropertyPredicate[] = []

/**
 * Advanced filters disclosure (tag contains, description-only, and the active
 * custom type's structured property predicates), extracted from
 * library-view.tsx for the bulk-tagging work (#1342) so the view file stays
 * under the 500-LOC cap. Self-contained: reads its filter state from the
 * store, and counts its active facets through the same shared pipeline the
 * Library list and the Timeline filter with (Plan 299).
 */
export const LibraryAdvancedFilters = () => {
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const tagQuery = useStudioStore((s) => s.tagQuery)
  const setTagQuery = useStudioStore((s) => s.setTagQuery)
  const hasDescriptionOnly = useStudioStore((s) => s.hasDescriptionOnly)
  const setHasDescriptionOnly = useStudioStore((s) => s.setHasDescriptionOnly)
  const propertyPredicates = useStudioStore((s) => s.propertyPredicates) ?? NO_PREDICATES
  const clearPropertyPredicates = useStudioStore((s) => s.clearPropertyPredicates)
  const typeFilter = useStudioStore((s) => s.typeFilter) ?? 'all'
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes) ?? NO_CUSTOM_TYPES

  const activeCount = buildEntityFilter(
    { tagQuery, hasDescriptionOnly, propertyPredicates },
    resolveActivePropertyFields(typeFilter, customEntityTypes),
  ).activeCount
  const hasAdvancedFilters = activeCount > 0

  /** Clears only the advanced filter values (tag, description, properties). */
  const clearAdvancedFilters = () => {
    setTagQuery('')
    setHasDescriptionOnly(false)
    clearPropertyPredicates()
  }

  return (
    <div className="mb-4">
      <button
        onClick={() => { setAdvancedOpen(!advancedOpen) }}
        aria-expanded={advancedOpen}
        aria-controls="library-advanced-filters"
        className={cn(
          'flex min-h-touch items-center gap-1.5 rounded-md border px-3 text-label-lg font-medium transition-colors focus-ring',
          hasAdvancedFilters
            ? 'border-saffron/40 bg-saffron-soft/40 text-saffron-deep'
            : 'border-border bg-background text-ink-soft hover:border-saffron/40',
        )}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        {libraryT('library.advanced.label')}
        <ChevronDown
          className={cn('h-3 w-3 transition-transform', advancedOpen && 'rotate-180')}
          aria-hidden="true"
        />
        {hasAdvancedFilters && (
          <span className="ml-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-saffron px-1 text-badge font-bold text-saffron-foreground">
            {activeCount}
          </span>
        )}
      </button>

      {advancedOpen && (
        <div
          id="library-advanced-filters"
          className="mt-2 flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card/60 p-3"
        >
          <div className="w-full max-w-xs sm:w-56">
            <label
              htmlFor="library-tag-filter"
              className="mb-1 flex items-center gap-1 text-label font-semibold uppercase tracking-wide text-ink-faint"
            >
              <Tag className="h-3 w-3" aria-hidden="true" />
                {libraryT('library.advanced.tagFilter.label')}
            </label>
            <input
              id="library-tag-filter"
              type="text"
              value={tagQuery}
              onChange={(e) => { setTagQuery(e.target.value) }}
                placeholder={libraryT('library.advanced.tagFilter.placeholder')}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-label-lg text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
            />
          </div>

          <div className="flex min-h-touch items-center">
            <label
              htmlFor="library-desc-only"
              className="flex min-h-touch cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 focus-ring"
            >
              <Checkbox
                id="library-desc-only"
                checked={hasDescriptionOnly}
                onCheckedChange={(checked) => { setHasDescriptionOnly(Boolean(checked)) }}
              />
                {libraryT('library.advanced.hasDescription')}
            </label>
          </div>

          {hasAdvancedFilters && (
            <button
              onClick={clearAdvancedFilters}
              className="flex min-h-touch items-center gap-1 rounded-md px-2 text-label-lg font-medium text-ink-faint transition-colors hover:text-ink focus-ring"
            >
              <X className="h-3 w-3" aria-hidden="true" />
                {libraryT('library.advanced.clear')}
            </button>
          )}
          <LibraryPropertyFilters />
          <p className="w-full text-caption text-ink-faint">{libraryT('library.advanced.hint')}</p>
        </div>
      )}
    </div>
  )
}
