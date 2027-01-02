'use client'

/**
 * Saved-collections strip for the Library (ADR 060; filter model #1137, wiring #1341).
 *
 * Collapsed by default on every breakpoint so the strip never steals vertical
 * space on small screens. Expanded, it lists collections with their match
 * counts plus apply / rename / delete actions, and the Library's active filter
 * state can be saved under a name. Counts are memoized (claims indexed once,
 * one lexical pass per distinct query) and computed only while the strip is
 * open, so a collapsed strip triggers no work — and no counts ever download a
 * model or make a remote call. Applying a collection only writes the Library's
 * filter controls; it never creates, edits, or deletes notes.
 */
import { useMemo, useState, type FormEvent } from 'react'
import { Bookmark, BookmarkPlus, ChevronDown, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useStudioStore } from '@/lib/studio/store'
import {
  normalizeSavedSearchName,
  type SavedSearch,
  type SavedSearchMutationError,
} from '@/lib/studio/saved-searches'
import {
  computeSavedSearchCounts,
  libraryFiltersFromSavedSearch,
  savedSearchFromLibraryFilters,
  type SavedSearchMappingError,
} from '@/lib/studio/saved-searches-library'
import type { CustomTypeDef } from '@/lib/studio/custom-types'
import type { PropertyPredicate } from '@/lib/studio/property-predicates'
import { translate } from '@/lib/i18n/messages/library'
import { cn } from '@/lib/utils'

/** Shared empty count map so a closed strip passes a stable reference. */
const NO_COUNTS: Map<string, number> = new Map()

/** Shared empty lists so selector fallbacks keep a stable identity. */
const NO_CUSTOM_TYPES: readonly CustomTypeDef[] = []
const NO_PREDICATES: readonly PropertyPredicate[] = []

/** Toast copy for a refused save or rename. */
const mutationErrorCopy = (reason: SavedSearchMutationError): string =>
  translate(
    reason === 'name-taken'
      ? 'library.collections.nameTaken'
      : reason === 'limit-reached'
        ? 'library.collections.limitReached'
        : reason === 'not-found'
          ? 'library.collections.notFound'
          : 'library.collections.invalid',
  )

/** Toast copy for a refused save/apply translation. */
const mappingErrorCopy = (reason: SavedSearchMappingError): string =>
  translate(
    `library.collections.error.${reason}` as
      | 'library.collections.error.description-only'
      | 'library.collections.error.query-too-long'
      | 'library.collections.error.multiple-types'
      | 'library.collections.error.multiple-tags'
      | 'library.collections.error.claim-filters'
      | 'library.collections.error.unknown-type'
      | 'library.collections.error.property-without-type'
      | 'library.collections.error.unknown-property'
      | 'library.collections.error.unsupported-property-version',
  )

/** One saved collection row: name, count, and its apply/rename/delete actions. */
const SavedCollectionRow = ({
  saved,
  count,
  renaming,
  renameDraft,
  onRenameDraftChange,
  onStartRename,
  onRenameSubmit,
  onCancelRename,
  onApply,
  onDelete,
}: {
  saved: SavedSearch
  count: number
  renaming: boolean
  renameDraft: string
  onRenameDraftChange: (value: string) => void
  onStartRename: () => void
  onRenameSubmit: (event: FormEvent) => void
  onCancelRename: () => void
  onApply: () => void
  onDelete: () => void
}) => (
  <li className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-3 py-1.5">
    {renaming ? (
      <form onSubmit={onRenameSubmit} className="flex flex-1 flex-wrap items-center gap-2">
        <input
          type="text"
          value={renameDraft}
          onChange={(event) => { onRenameDraftChange(event.target.value) }}
          autoFocus
          required
          maxLength={60}
          aria-label={translate('library.collections.nameLabel')}
          className="min-h-touch flex-1 min-w-[160px] rounded-md border border-border bg-background px-2 text-label-lg text-ink focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
        />
        <button type="submit" className="min-h-touch rounded-md bg-primary px-2.5 text-label-lg font-semibold text-primary-foreground hover:opacity-90 focus-ring">
          {translate('library.collections.confirm')}
        </button>
        <button type="button" onClick={onCancelRename} className="min-h-touch rounded-md border border-border px-2.5 text-label-lg font-medium text-ink-soft hover:border-saffron/40 focus-ring">
          {translate('library.collections.cancel')}
        </button>
      </form>
    ) : (
      <>
        <span className="text-label-lg font-medium text-ink">{saved.name}</span>
        <span className="text-caption text-ink-faint">{translate('library.collections.count', String(count))}</span>
        <span className="ml-auto flex items-center gap-1">
          <button
            onClick={onApply}
            className="flex min-h-touch items-center rounded-md px-2 text-label-lg font-medium text-ink-soft transition-colors hover:text-ink focus-ring"
          >
            {translate('library.collections.apply')}
          </button>
          <button
            onClick={onStartRename}
            aria-label={`${translate('library.collections.rename')} ${saved.name}`}
            className="flex min-h-touch min-w-touch items-center justify-center rounded-md text-ink-faint transition-colors hover:text-ink focus-ring"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            onClick={onDelete}
            aria-label={`${translate('library.collections.delete')} ${saved.name}`}
            className="flex min-h-touch min-w-touch items-center justify-center rounded-md text-ink-faint transition-colors hover:text-amber-600 focus-ring"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </span>
      </>
    )}
  </li>
)

/** Collapsed-by-default saved-collections strip rendered by the Library view. */
export const SavedCollectionsStrip = () => {
  const savedSearches = useStudioStore((s) => s.savedSearches)
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const addSavedSearch = useStudioStore((s) => s.addSavedSearch)
  const renameSavedSearch = useStudioStore((s) => s.renameSavedSearch)
  const removeSavedSearch = useStudioStore((s) => s.removeSavedSearch)
  const searchQuery = useStudioStore((s) => s.searchQuery)
  const setSearchQuery = useStudioStore((s) => s.setSearchQuery)
  const typeFilter = useStudioStore((s) => s.typeFilter)
  const setTypeFilter = useStudioStore((s) => s.setTypeFilter)
  const tagQuery = useStudioStore((s) => s.tagQuery)
  const setTagQuery = useStudioStore((s) => s.setTagQuery)
  const hasDescriptionOnly = useStudioStore((s) => s.hasDescriptionOnly)
  const propertyPredicates = useStudioStore((s) => s.propertyPredicates) ?? NO_PREDICATES
  const setPropertyPredicates = useStudioStore((s) => s.setPropertyPredicates)
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes) ?? NO_CUSTOM_TYPES
  const semanticMode = useStudioStore((s) => s.semanticSearchEnabled)
  const setSemanticMode = useStudioStore((s) => s.setSemanticSearchEnabled)

  const [open, setOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  // Counts exist only while the strip is expanded; a closed strip shares one
  // stable empty map and recomputes nothing on corpus edits.
  const counts = useMemo(
    // `undefined` is the helper's "now": resolving it inside the helper keeps
    // the render body free of a Date.now() call (react-hooks/purity).
    () =>
      open
        ? computeSavedSearchCounts(entities, claims, savedSearches, undefined, customEntityTypes)
        : NO_COUNTS,
    [open, entities, claims, savedSearches, customEntityTypes],
  )

  const submitSave = (event: FormEvent) => {
    event.preventDefault()
    const mapped = savedSearchFromLibraryFilters(
      {
        searchQuery,
        semanticSearchEnabled: semanticMode,
        typeFilter,
        tagQuery,
        hasDescriptionOnly,
        propertyPredicates,
      },
      customEntityTypes,
    )
    if (!mapped.ok) {
      toast.error(mappingErrorCopy(mapped.reason))
      return
    }
    const result = addSavedSearch({ ...mapped.value, name: normalizeSavedSearchName(nameDraft) })
    if (!result.ok) {
      toast.error(mutationErrorCopy(result.reason))
      return
    }
    toast.success(translate('library.collections.saved', result.saved.name))
    setSaveOpen(false)
    setNameDraft('')
  }

  const apply = (saved: SavedSearch) => {
    const mapped = libraryFiltersFromSavedSearch(saved, customEntityTypes)
    if (!mapped.ok) {
      toast.error(mappingErrorCopy(mapped.reason))
      return
    }
    setSearchQuery(mapped.value.searchQuery)
    setSemanticMode(mapped.value.semanticSearchEnabled)
    setTypeFilter(mapped.value.typeFilter)
    setTagQuery(mapped.value.tagQuery)
    // Predicates are restored after the type, and never before it: the type
    // action reconciles, so setting them first would let it drop them.
    setPropertyPredicates(mapped.value.propertyPredicates)
    toast.success(translate('library.collections.applied', saved.name))
  }

  const submitRename = (saved: SavedSearch) => (event: FormEvent) => {
    event.preventDefault()
    const result = renameSavedSearch(saved.id, normalizeSavedSearchName(renameDraft))
    if (!result.ok) {
      toast.error(mutationErrorCopy(result.reason))
      return
    }
    toast.success(translate('library.collections.renamed', result.saved.name))
    setRenamingId(null)
    setRenameDraft('')
  }

  const remove = (saved: SavedSearch) => {
    if (removeSavedSearch(saved.id)) {
      toast.success(translate('library.collections.deleted', saved.name))
    } else {
      toast.error(translate('library.collections.notFound'))
    }
  }

  return (
    <section className="mb-4" aria-label={translate('library.collections.panelLabel')}>
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => { setOpen(!open) }}
          aria-expanded={open}
          aria-controls="library-saved-collections"
          className={cn(
            'flex min-h-touch items-center gap-1.5 rounded-md border px-3 text-label-lg font-medium transition-colors focus-ring',
            open
              ? 'border-saffron/40 bg-saffron-soft/40 text-saffron-deep'
              : 'border-border bg-background text-ink-soft hover:border-saffron/40',
          )}
        >
          <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
          {translate('library.collections.label')}
          {savedSearches.length > 0 && (
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-saffron px-1 text-badge font-bold text-saffron-foreground">
              {savedSearches.length}
            </span>
          )}
          <ChevronDown
            className={cn('h-3 w-3 transition-transform', open && 'rotate-180')}
            aria-hidden="true"
          />
        </button>

        {saveOpen ? (
          <form onSubmit={submitSave} className="flex flex-1 flex-wrap items-center gap-2">
            <label htmlFor="library-saved-collection-name" className="sr-only">
              {translate('library.collections.nameLabel')}
            </label>
            <input
              id="library-saved-collection-name"
              type="text"
              value={nameDraft}
              onChange={(event) => { setNameDraft(event.target.value) }}
              autoFocus
              required
              maxLength={60}
              placeholder={translate('library.collections.namePlaceholder')}
              className="min-h-touch min-w-[200px] flex-1 rounded-md border border-border bg-background px-3 text-label-lg text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
            />
            <button type="submit" className="flex min-h-touch items-center gap-1 rounded-md bg-primary px-3 text-label-lg font-semibold text-primary-foreground hover:opacity-90 focus-ring">
              <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
              {translate('library.collections.confirm')}
            </button>
            <button
              type="button"
              onClick={() => { setSaveOpen(false); setNameDraft('') }}
              className="min-h-touch rounded-md border border-border px-2.5 text-label-lg font-medium text-ink-soft hover:border-saffron/40 focus-ring"
            >
              {translate('library.collections.cancel')}
            </button>
          </form>
        ) : (
          <button
            onClick={() => { setSaveOpen(true); setOpen(true) }}
            className="flex min-h-touch items-center gap-1 rounded-md border border-border bg-background px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
          >
            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
            {translate('library.collections.save')}
          </button>
        )}
      </div>

      {open && (
        <div id="library-saved-collections" className="mt-2">
          {savedSearches.length === 0 ? (
            <p className="rounded-md border border-border bg-card/60 px-3 py-2 text-caption text-ink-faint">
              {translate('library.collections.empty')}
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {savedSearches.map((saved) => (
                <SavedCollectionRow
                  key={saved.id}
                  saved={saved}
                  count={counts.get(saved.id) ?? 0}
                  renaming={renamingId === saved.id}
                  renameDraft={renameDraft}
                  onRenameDraftChange={setRenameDraft}
                  onStartRename={() => { setRenamingId(saved.id); setRenameDraft(saved.name) }}
                  onRenameSubmit={submitRename(saved)}
                  onCancelRename={() => { setRenamingId(null); setRenameDraft('') }}
                  onApply={() => { apply(saved) }}
                  onDelete={() => { remove(saved) }}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
