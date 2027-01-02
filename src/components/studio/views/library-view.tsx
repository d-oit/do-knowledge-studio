'use client'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useStudioStore, useFilteredEntities } from '@/lib/studio/store'
import { sortEntitiesBy } from '@/lib/studio/library-ordering'
import { ToggleButtonGroup, ViewEmptyState, ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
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
  Plus,
  Search,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { EntityGrid, EntityTable } from './library-entities'
import { EntityPropertyTable } from './library-property-table'
import { LibraryAdvancedFilters } from './library-advanced-filters'
import { buildEntityFilter, resolveActivePropertyFields } from '@/lib/studio/entity-filter-pipeline'
import { LibraryBulkActionBar, LibrarySelectionToggle } from './library-bulk-tagging'
import { LibraryClaimsList } from './library-claims-list'
import { LibraryFooter } from './library-footer'
import { LibrarySortControls, type SearchSortField } from './library-sort-controls'
import { TypeFilterButtons } from './type-filter-buttons'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import { translate as navT } from '@/lib/i18n/messages/nav'
import { SavedCollectionsStrip } from './library-saved-collections'


/** Initial number of entities rendered before the "Show all" expansion (large-list cap). */
const LIBRARY_INITIAL_LIMIT = 24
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
  const propertyPredicates = useStudioStore((s) => s.propertyPredicates)
  const clearPropertyPredicates = useStudioStore((s) => s.clearPropertyPredicates)
  const viewMode = useStudioStore((s) => s.viewMode)
  const setViewMode = useStudioStore((s) => s.setViewMode)
  const showAll = useStudioStore((s) => s.showAll)
  const setShowAll = useStudioStore((s) => s.setShowAll)
  const startEdit = useStudioStore((s) => s.startEdit)
  const startNew = useStudioStore((s) => s.startNew)
  const searchQuery = useStudioStore((s) => s.searchQuery)
  const setSearchQuery = useStudioStore((s) => s.setSearchQuery)
  const libraryClaimsMode = useStudioStore((s) => s.libraryClaimsMode)
  const semanticMode = useStudioStore((s) => s.semanticSearchEnabled)
  const setSemanticMode = useStudioStore((s) => s.setSemanticSearchEnabled)
  // Bulk selection (#1342): the selected ids live in the store, independent
  // of mounted rows, so virtualization scrolling, layout switches, and
  // re-sorting cannot lose them.
  const bulkSelectionActive = useStudioStore((s) => s.bulkSelectionActive)
  const bulkSelectedIds = useStudioStore((s) => s.bulkSelectedIds)
  const toggleBulkSelectedId = useStudioStore((s) => s.toggleBulkSelectedId)
  const clearBulkSelection = useStudioStore((s) => s.clearBulkSelection)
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

  // The advanced facets (tag, description, structured properties) come from the
  // shared pipeline, so the list, the badge, and the timeline can never
  // disagree about which records a predicate admits (Plan 299).
  const activePropertyFields = useMemo(
    () => resolveActivePropertyFields(typeFilter, customEntityTypes),
    [typeFilter, customEntityTypes],
  )
  const entityFilter = useMemo(
    () =>
      buildEntityFilter(
        { tagQuery, hasDescriptionOnly, propertyPredicates: propertyPredicates ?? [] },
        activePropertyFields,
      ),
    [tagQuery, hasDescriptionOnly, propertyPredicates, activePropertyFields],
  )
  const advancedFilteredEntities = useMemo(
    () => baseEntities.filter((entity) => entityFilter.passes(entity)),
    [baseEntities, entityFilter],
  )

  // Switching the result scope (query, filters, semantic mode) clears the
  // selection instead of silently covering records the new scope may hide.
  // Sorting and layout switches intentionally keep the selection.
  const scopeSignature = [
    searchQuery,
    typeFilter,
    tagQuery,
    String(hasDescriptionOnly),
    JSON.stringify(propertyPredicates ?? []),
    String(semanticMode),
  ].join('|')
  const lastScopeRef = useRef(scopeSignature)
  useEffect(() => {
    if (lastScopeRef.current === scopeSignature) return
    lastScopeRef.current = scopeSignature
    if (bulkSelectionActive) clearBulkSelection()
  }, [scopeSignature, bulkSelectionActive, clearBulkSelection])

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
    clearPropertyPredicates()
  }, [setSearchQuery, setTypeFilter, setTagQuery, setHasDescriptionOnly, clearPropertyPredicates])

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

  const visibleIds = useMemo(() => visibleEntities.map((e) => e.id), [visibleEntities])
  const filteredIds = useMemo(
    () => advancedFilteredEntities.map((e) => e.id),
    [advancedFilteredEntities],
  )
  /** Shared selection plumbing for the three row renderers. */
  const selection = {
    selecting: bulkSelectionActive,
    selectedIds: bulkSelectedIds,
    onToggleSelect: toggleBulkSelectedId,
  }

  // Claims-list session (#1343): the list replaces entity browsing wholesale
  // (entity search/filters do not apply to claims); exiting restores the grid.
  // All hooks above are unconditional, so this early return stays hook-safe.
  if (libraryClaimsMode) {
    return (
      <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-5xl')}>
        <ViewHeader
          icon={LayoutGrid}
          title={navT('nav.library.title')}
          subtitle={libraryT('library.subtitle')}
        />
        <LibraryClaimsList />
      </div>
    )
  }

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
            placeholder={libraryT('library.searchPlaceholder')}
            aria-label={libraryT('library.searchAriaLabel')}
            className="w-full min-h-touch rounded-md border border-border bg-background py-2 pl-9 pr-14 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 min-h-touch min-w-touch -translate-y-1/2 flex items-center justify-center text-ink-faint hover:text-ink focus-ring rounded"
              aria-label={libraryT('library.clearSearch')}
              title={libraryT('library.clearSearch')}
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

        <ToggleButtonGroup label={libraryT('library.viewMode.label')}>
          <button
            onClick={() => { setViewMode('grid') }}
            className={cn(
              'rounded min-h-touch min-w-touch flex items-center justify-center p-1.5 transition-colors focus-ring',
              viewMode === 'grid' ? 'bg-muted text-ink' : 'text-ink-faint hover:text-ink',
            )}
            aria-label={libraryT('library.viewMode.grid')}
            title={libraryT('library.viewMode.grid')}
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
            aria-label={libraryT('library.viewMode.list')}
            title={libraryT('library.viewMode.list')}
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

        <LibrarySelectionToggle />

        <button
          onClick={() => { startNew() }}
          className="flex min-h-touch items-center gap-1 rounded-md bg-primary px-3 text-label-lg font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring"
        >
          <Plus className="h-3.5 w-3.5" />
          {libraryT('library.action.new')}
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

      <LibraryAdvancedFilters />

      {/* Bulk tagging action bar — visible whenever selection mode is on */}
      {bulkSelectionActive && (
        <LibraryBulkActionBar visibleIds={visibleIds} filteredIds={filteredIds} />
      )}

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
          selection={selection}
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
          selection={selection}
        />
      )}
      {visibleEntities.length > 0 && viewMode === 'list' && activePropertyTable === null && (
        <EntityTable
          entities={visibleEntities}
          startEdit={startEdit}
          matchSignals={matchSignals}
          selection={selection}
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