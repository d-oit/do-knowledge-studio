'use client'

import { useState, useCallback, useEffect, useMemo } from 'react'
import { useStudioStore, useFilteredEntities } from '@/lib/studio/store'
import { sortEntitiesBy } from '@/lib/studio/library-ordering'
import { ToggleButtonGroup, ViewEmptyState, ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
import { Checkbox } from '@/components/ui/checkbox'
import { SemanticSearchToggle } from './semantic-search-toggle'
import {
  SemanticStatusBanner,
  buildMatchSignals,
  resolveSemanticEntities,
  useSemanticSearch,
} from './library-semantic-search'
import type { MatchSignals } from './library-entities'
import {
  FileText,
  LayoutGrid,
  List as ListIcon,
  ArrowUpDown,
  Plus,
  Search,
  X,
  SlidersHorizontal,
  Tag,
  ChevronDown,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { EntityGrid, EntityTable } from './library-entities'
import { EntityPropertyTable } from './library-property-table'
import { LibrarySortControls, type SearchSortField } from './library-sort-controls'
import { TypeFilterButtons } from './type-filter-buttons'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import { translate as navT } from '@/lib/i18n/messages/nav'
import { SavedCollectionsStrip } from './library-saved-collections'


/** Label for the advanced filters disclosure toggle. */
const ADVANCED_FILTERS_LABEL = 'Advanced filters'
/** Helper text shown inside the advanced filters panel. */
const ADVANCED_FILTERS_HINT = 'Narrow results with type-specific options'
/** Label for the tag filter input. */
const TAG_FILTER_LABEL = 'Tag contains'
/** Placeholder text for the tag filter input. */
const TAG_FILTER_PLACEHOLDER = 'e.g. research'
/** Checkbox label for filtering to entities with descriptions. */
const HAS_DESCRIPTION_LABEL = 'Only show entities with a description'
/** Button label to clear only the advanced filter values. */
const CLEAR_ADVANCED_LABEL = 'Clear advanced filters'
/** Initial number of entities rendered before the "Show all" expansion (large-list cap). */
const LIBRARY_INITIAL_LIMIT = 24
/** Label for the button that expands the entity list beyond the initial cap. */
const showAllLabel = (total: number): string => `Show all ${total} entities`
/** Label for the button that collapses the expanded entity list. */
const SHOW_FEWER_LABEL = 'Show fewer'
/** Shared empty signal map so the lexical path passes a stable reference. */
const NO_MATCH_SIGNALS: MatchSignals = new Map()

/** Empty/error placeholder when the library has no entities or no matches. */
const LibraryEmptyState = ({
  hasEntities,
  onStartNew,
  onClearFilters,
}: {
  hasEntities: boolean
  onStartNew: () => void
  onClearFilters: () => void
}) => {
  if (!hasEntities) {
    return (
      <ViewEmptyState
        icon={FileText}
        title={libraryT('library.empty.title')}
        body={libraryT('library.empty.body')}
        actionLabel={libraryT('library.empty.action')}
        actionIcon={Plus}
        onAction={onStartNew}
      />
    )
  }
  return (
    <ViewEmptyState
      icon={Search}
      title={libraryT('library.noMatches.title')}
      body={libraryT('library.noMatches.body')}
      actionLabel={libraryT('library.noMatches.action')}
      actionIcon={X}
      onAction={onClearFilters}
    />
  )
}

/** Result count + Show-all toggle row under the library grid/table. */
const LibraryFooter = ({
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

/** Entity library view with grid/list layout, search, type filters, and sort controls. */
export const LibraryView = () => {
  const allEntities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const typeFilter = useStudioStore((s) => s.typeFilter)
  const setTypeFilter = useStudioStore((s) => s.setTypeFilter)
  const sortBy = useStudioStore((s) => s.sortBy)
  const setSortBy = useStudioStore((s) => s.setSortBy)
  const sortDir = useStudioStore((s) => s.sortDir)
  const setSortDir = useStudioStore((s) => s.setSortDir)
  const customEntityTypesRaw = useStudioStore((s) => s.customEntityTypes)
  const customEntityTypes = useMemo(() => customEntityTypesRaw ?? [], [customEntityTypesRaw])
  const tagQuery = useStudioStore((s) => s.tagQuery)
  const setTagQuery = useStudioStore((s) => s.setTagQuery)
  const hasDescriptionOnly = useStudioStore((s) => s.hasDescriptionOnly)
  const setHasDescriptionOnly = useStudioStore((s) => s.setHasDescriptionOnly)
  const viewMode = useStudioStore((s) => s.viewMode)
  const setViewMode = useStudioStore((s) => s.setViewMode)
  const showAll = useStudioStore((s) => s.showAll)
  const setShowAll = useStudioStore((s) => s.setShowAll)
  const startEdit = useStudioStore((s) => s.startEdit)
  const startNew = useStudioStore((s) => s.startNew)
  const searchQuery = useStudioStore((s) => s.searchQuery)
  const setSearchQuery = useStudioStore((s) => s.setSearchQuery)
  const semanticMode = useStudioStore((s) => s.semanticSearchEnabled)
  const setSemanticMode = useStudioStore((s) => s.setSemanticSearchEnabled)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  // Search ordering is its own preference (#1337): relevance by default,
  // independent of the persisted browse sort.
  const [searchSortField, setSearchSortField] = useState<SearchSortField>('relevance')
  const { semanticOutcome, semanticBusy, semanticProgress } = useSemanticSearch(
    semanticMode,
    searchQuery,
    allEntities,
    claims,
    typeFilter,
  )

  const semanticQuery = searchQuery.trim()

  // A fresh search starts from the relevance default; the browse sort is left
  // untouched so clearing the query restores it.
  useEffect(() => {
    if (semanticQuery === '') setSearchSortField('relevance')
  }, [semanticQuery])

  const effectiveSearchField =
    semanticQuery === '' || searchSortField === 'relevance' ? undefined : searchSortField
  const filteredEntities = useFilteredEntities(effectiveSearchField)

  const entityById = useMemo(
    () => new Map(allEntities.map((e) => [e.id, e])),
    [allEntities],
  )

  const semanticActive = semanticMode && semanticQuery !== ''

  // Resolves semantic results (entity ids, or claim ids via their entity) to
  // entities in rank order — deduped and type-filtered — mirroring what the
  // lexical path renders into the grid/table. Relevance stays highest-first
  // regardless of the direction control; an explicit field sort orders the
  // matches (#1337).
  const semanticEntities = useMemo(
    () => {
      if (semanticOutcome === null) return []
      const resolved = resolveSemanticEntities(semanticOutcome, entityById, typeFilter)
      if (searchSortField === 'relevance') return resolved
      return sortEntitiesBy(resolved, searchSortField, sortDir)
    },
    [semanticOutcome, entityById, typeFilter, searchSortField, sortDir],
  )

  // Per-entity retriever signals ("Keyword" / "Meaning" / both) for the
  // hybrid outcome, keyed the same way the grid resolves entities.
  const matchSignals = useMemo(
    () =>
      semanticOutcome === null
        ? NO_MATCH_SIGNALS
        : buildMatchSignals(semanticOutcome, entityById, typeFilter),
    [semanticOutcome, entityById, typeFilter],
  )

  // While the first semantic result is pending (e.g. model download), fall
  // back to lexical ranking so the grid never flickers blank.
  const baseEntities =
    semanticActive && semanticOutcome !== null ? semanticEntities : filteredEntities

  const advancedFilteredEntities = useMemo(() => {
    const tag = tagQuery.trim().toLowerCase()
    if (!tag && !hasDescriptionOnly) return baseEntities
    return baseEntities.filter(
      (e) =>
        (!tag || e.tags.some((et) => et.toLowerCase().includes(tag))) &&
        (!hasDescriptionOnly || e.description.trim().length > 0),
    )
  }, [baseEntities, tagQuery, hasDescriptionOnly])

  // Per-type property table: when the active filter is a custom type with
  // fields, the list view shows one column per field instead of the generic
  // type/tags columns (every row shares the type, and properties are the
  // interesting metadata). Grid mode is unchanged.
  const activePropertyTable = useMemo(() => {
    if (typeFilter === 'all') return null
    const def = customEntityTypes.find((candidate) => candidate.id === typeFilter)
    if (def === undefined || def.fields.length === 0) return null
    return { typeLabel: def.label, columns: def.fields }
  }, [customEntityTypes, typeFilter])

  const hasAdvancedFilters = tagQuery.trim().length > 0 || hasDescriptionOnly

  // Large-list guard: render only the first LIBRARY_INITIAL_LIMIT entities by
  // default and let the user expand with "Show all" (plans/122).
  const isCapped = advancedFilteredEntities.length > LIBRARY_INITIAL_LIMIT
  const visibleEntities =
    showAll || !isCapped
      ? advancedFilteredEntities
      : advancedFilteredEntities.slice(0, LIBRARY_INITIAL_LIMIT)

  /** Resets all filter and search state to defaults. */
  const clearFilters = useCallback(() => {
    setSearchQuery('')
    setTypeFilter('all')
    setTagQuery('')
    setHasDescriptionOnly(false)
  }, [setSearchQuery, setTypeFilter, setTagQuery, setHasDescriptionOnly])

  /** Clears only the advanced filter values (tag query and description toggle). */
  const clearAdvancedFilters = useCallback(() => {
    setTagQuery('')
    setHasDescriptionOnly(false)
  }, [setTagQuery, setHasDescriptionOnly])

  /** Stable handler for the semantic search toggle (memoized component). */
  const onSemanticToggleChange = useCallback(
    (checked: boolean) => {
      setSemanticMode(checked)
    },
    [setSemanticMode],
  )

  /** Direction toggle: activation applies the opposite direction (#1337). */
  const onToggleSortDir = useCallback(() => {
    setSortDir(sortDir === 'asc' ? 'desc' : 'asc')
  }, [setSortDir, sortDir])

  return (
    <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-5xl')}>
      <ViewHeader
        icon={LayoutGrid}
        title={navT('nav.library.title')}
        subtitle={libraryT('library.subtitle')}
      />

      {/* Controls */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by name, description, or tag…"
            aria-label="Search library"
            className="w-full min-h-touch rounded-md border border-border bg-background py-2 pl-9 pr-14 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 min-h-touch min-w-touch -translate-y-1/2 flex items-center justify-center text-ink-faint hover:text-ink focus-ring rounded"
              aria-label="Clear search"
              title="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <SemanticSearchToggle
          checked={semanticMode}
          onCheckedChange={onSemanticToggleChange}
          className="shrink-0"
        />

        <TypeFilterButtons value={typeFilter} onChange={setTypeFilter} customTypes={customEntityTypes} />

        <ToggleButtonGroup label="View mode">
          <button
            onClick={() => { setViewMode('grid') }}
            className={cn(
              'rounded min-h-touch min-w-touch flex items-center justify-center p-1.5 transition-colors focus-ring',
              viewMode === 'grid' ? 'bg-muted text-ink' : 'text-ink-faint hover:text-ink',
            )}
            aria-label="Grid view"
            title="Grid view"
            aria-pressed={viewMode === 'grid'}
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
          <button
            onClick={() => { setViewMode('list') }}
            className={cn(
              'rounded min-h-touch min-w-touch flex items-center justify-center p-1.5 transition-colors focus-ring',
              viewMode === 'list' ? 'bg-muted text-ink' : 'text-ink-faint hover:text-ink',
            )}
            aria-label="List view"
            title="List view"
            aria-pressed={viewMode === 'list'}
          >
            <ListIcon className="h-4 w-4" />
          </button>
        </ToggleButtonGroup>

        <LibrarySortControls
          queryActive={semanticQuery !== ''}
          searchField={searchSortField}
          onSearchFieldChange={setSearchSortField}
          browseField={sortBy}
          onBrowseFieldChange={setSortBy}
          sortDir={sortDir}
          onToggleSortDir={onToggleSortDir}
        />

        <button
          onClick={() => { startNew() }}
          className="flex min-h-touch items-center gap-1 rounded-md bg-primary px-3 text-label-lg font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring"
        >
          <Plus className="h-3.5 w-3.5" />
          New
        </button>
      </div>

      {/* Saved collections (ADR 060) — collapsed by default, applied via the filter controls above */}
      <SavedCollectionsStrip />

      {/* Semantic search status — surfaces loading and lexical fallback states */}
      <SemanticStatusBanner
        active={semanticActive}
        busy={semanticBusy}
        outcome={semanticOutcome}
        progress={semanticProgress}
      />

      {/* Advanced filters disclosure */}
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
          {ADVANCED_FILTERS_LABEL}
          <ChevronDown
            className={cn('h-3 w-3 transition-transform', advancedOpen && 'rotate-180')}
            aria-hidden="true"
          />
          {hasAdvancedFilters && (
            <span className="ml-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-saffron px-1 text-badge font-bold text-saffron-foreground">
              {Number(hasDescriptionOnly) + (tagQuery.trim() ? 1 : 0)}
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
                {TAG_FILTER_LABEL}
              </label>
              <input
                id="library-tag-filter"
                type="text"
                value={tagQuery}
                onChange={(e) => { setTagQuery(e.target.value) }}
                placeholder={TAG_FILTER_PLACEHOLDER}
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
                {HAS_DESCRIPTION_LABEL}
              </label>
            </div>

            {hasAdvancedFilters && (
              <button
                onClick={clearAdvancedFilters}
                className="flex min-h-touch items-center gap-1 rounded-md px-2 text-label-lg font-medium text-ink-faint transition-colors hover:text-ink focus-ring"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                {CLEAR_ADVANCED_LABEL}
              </button>
            )}
            <p className="w-full text-caption text-ink-faint">{ADVANCED_FILTERS_HINT}</p>
          </div>
        )}
      </div>

      {/* Empty states — only when there is truly nothing to render below */}
      {(allEntities.length === 0 || advancedFilteredEntities.length === 0) && (
        <LibraryEmptyState
          hasEntities={allEntities.length > 0}
          onStartNew={() => { startNew() }}
          onClearFilters={clearFilters}
        />
      )}

      {/* Grid view */}
      {visibleEntities.length > 0 && viewMode === 'grid' && (
        <EntityGrid
          entities={visibleEntities}
          startEdit={startEdit}
          matchSignals={matchSignals}
        />
      )}

      {/* List view — per-type property table for fielded custom types */}
      {visibleEntities.length > 0 && viewMode === 'list' && activePropertyTable !== null && (
        <EntityPropertyTable
          entities={visibleEntities}
          startEdit={startEdit}
          typeLabel={activePropertyTable.typeLabel}
          columns={activePropertyTable.columns}
          matchSignals={matchSignals}
        />
      )}
      {visibleEntities.length > 0 && viewMode === 'list' && activePropertyTable === null && (
        <EntityTable
          entities={visibleEntities}
          startEdit={startEdit}
          matchSignals={matchSignals}
        />
      )}

      <LibraryFooter
        isCapped={isCapped}
        visibleCount={visibleEntities.length}
        totalCount={advancedFilteredEntities.length}
        showAll={showAll}
        onToggleShowAll={() => {
          setShowAll(!showAll)
        }}
      />
    </div>
  )
}