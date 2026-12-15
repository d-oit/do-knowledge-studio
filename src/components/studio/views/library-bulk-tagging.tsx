'use client'

import { useMemo, useState } from 'react'
import { useStudioStore } from '@/lib/studio/store'
import {
  BULK_TAG_ADD,
  BULK_TAG_REMOVE,
  indexEntitiesById,
  normalizeBulkTag,
  planBulkTagChange,
  type BulkTagOperation,
} from '@/lib/studio/bulk-tagging'
import { ListChecks, Undo2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAnnouncer } from '@/lib/a11y/announcer'
import { ToggleButtonGroup } from '../ui/shared-primitives'
import { translate as libraryT } from '@/lib/i18n/messages/library'

/** Shared pill styling for the bar's inactive toggle buttons. */
const BAR_TOGGLE_INACTIVE_CLASS =
  'flex min-h-touch items-center rounded px-3 text-label-lg font-medium text-ink-faint transition-colors hover:text-ink focus-ring'
/** Shared pill styling for the bar's active toggle buttons. */
const BAR_TOGGLE_ACTIVE_CLASS =
  'flex min-h-touch items-center rounded bg-muted px-3 text-label-lg font-medium text-ink transition-colors focus-ring'

/** Labelled 44px toggle that enters/exits Library selection mode (#1342). */
export const LibrarySelectionToggle = () => {
  const active = useStudioStore((s) => s.bulkSelectionActive)
  const setActive = useStudioStore((s) => s.setBulkSelectionActive)
  return (
    <button
      onClick={() => { setActive(!active) }}
      aria-pressed={active}
      className={cn(
        'flex min-h-touch min-w-touch items-center gap-1.5 rounded-md border px-3 text-label-lg font-medium transition-colors focus-ring',
        active
          ? 'border-saffron/40 bg-saffron-soft/40 text-saffron-deep'
          : 'border-border bg-background text-ink-soft hover:border-saffron/40',
      )}
    >
      <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
      {active ? libraryT('library.bulk.exitSelection') : libraryT('library.bulk.selectRecords')}
    </button>
  )
}

/** Which records a bulk tag change applies to. */
type BulkScope = 'selected' | 'allFiltered'

/** Props of the bulk action bar. */
export interface LibraryBulkActionBarProps {
  /** Ids of the records currently rendered (the visible page). */
  visibleIds: readonly string[]
  /** Ids of every record the active filters match, selected or not. */
  filteredIds: readonly string[]
}

/**
 * Bulk tagging action bar (#1342): selected count + cancel always visible,
 * an add/remove tag choice, the explicit scope choice ("selected" vs "all N
 * filtered"), a live "will affect N records" preview, and one Apply that
 * commits through the store as a single reversible batch.
 */
export const LibraryBulkActionBar = ({ visibleIds, filteredIds }: LibraryBulkActionBarProps) => {
  const announce = useAnnouncer()
  const selectedIds = useStudioStore((s) => s.bulkSelectedIds)
  const entities = useStudioStore((s) => s.entities)
  const setBulkSelectedIds = useStudioStore((s) => s.setBulkSelectedIds)
  const setBulkSelectionActive = useStudioStore((s) => s.setBulkSelectionActive)
  const applyBulkTagChange = useStudioStore((s) => s.applyBulkTagChange)
  const bulkUndoAvailable = useStudioStore((s) => s.bulkUndoAvailable)
  const undo = useStudioStore((s) => s.undo)
  const [operation, setOperation] = useState<BulkTagOperation>(BULK_TAG_ADD)
  const [scope, setScope] = useState<BulkScope>('selected')
  const [tagInput, setTagInput] = useState('')

  const tag = normalizeBulkTag(tagInput)
  // Built once per corpus version: typing in the tag input re-plans on every
  // keystroke, so the preview must not scan the corpus per selected id.
  const entityById = useMemo(() => indexEntitiesById(entities), [entities])
  // Preview against the CURRENT corpus, exactly like the commit will: the
  // count is what would change, not what is merely selected. The raw input is
  // passed through — plan/apply normalize once, matching the editor's single
  // strip, so a double `#` cannot be stripped twice.
  const affectedCount = tag === ''
    ? 0
    : planBulkTagChange(
        entities,
        scope === 'selected' ? [...selectedIds] : filteredIds,
        tagInput,
        operation,
        entityById,
      ).changed.length

  const onApply = () => {
    if (tag === '') return
    const outcome = applyBulkTagChange({
      ids: scope === 'selected' ? [...selectedIds] : filteredIds,
      tag: tagInput,
      operation,
    })
    if (outcome.changedCount > 0) {
      announce(
        libraryT(
          operation === BULK_TAG_ADD
            ? 'library.bulk.announce.added'
            : 'library.bulk.announce.removed',
          String(outcome.changedCount),
          tag,
        ),
      )
      setTagInput('')
    } else {
      announce(libraryT('library.bulk.announce.noChanges'))
    }
  }

  const onUndo = () => {
    undo()
    announce(libraryT('library.bulk.announce.undone'))
  }

  return (
    <section
      aria-label={libraryT('library.bulk.barLabel')}
      className="mb-4 rounded-lg border border-saffron/40 bg-saffron-soft/30 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-saffron-deep" aria-hidden="true" />
          <span className="text-label-lg font-semibold text-ink">
            {libraryT('library.bulk.selectedCount', String(selectedIds.size))}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setBulkSelectedIds(visibleIds) }}
            className={BAR_TOGGLE_INACTIVE_CLASS}
          >
            {libraryT('library.bulk.selectVisible')}
          </button>
          <button
            onClick={() => { setBulkSelectionActive(false) }}
            className={BAR_TOGGLE_INACTIVE_CLASS}
          >
            {libraryT('library.bulk.cancel')}
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <ToggleButtonGroup label={libraryT('library.bulk.tagActionLabel')}>
          <button
            onClick={() => { setOperation(BULK_TAG_ADD) }}
            aria-pressed={operation === BULK_TAG_ADD}
            className={operation === BULK_TAG_ADD ? BAR_TOGGLE_ACTIVE_CLASS : BAR_TOGGLE_INACTIVE_CLASS}
          >
            {libraryT('library.bulk.addTag')}
          </button>
          <button
            onClick={() => { setOperation(BULK_TAG_REMOVE) }}
            aria-pressed={operation === BULK_TAG_REMOVE}
            className={operation === BULK_TAG_REMOVE ? BAR_TOGGLE_ACTIVE_CLASS : BAR_TOGGLE_INACTIVE_CLASS}
          >
            {libraryT('library.bulk.removeTag')}
          </button>
        </ToggleButtonGroup>

        <div className="w-full max-w-xs sm:w-48">
          <label
            htmlFor="library-bulk-tag"
            className="mb-1 flex items-center gap-1 text-label font-semibold uppercase tracking-wide text-ink-faint"
          >
            {operation === BULK_TAG_ADD
              ? libraryT('library.bulk.addTag')
              : libraryT('library.bulk.removeTag')}
          </label>
          <input
            id="library-bulk-tag"
            type="text"
            value={tagInput}
            onChange={(e) => { setTagInput(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onApply()
            }}
            placeholder={
              operation === BULK_TAG_ADD
                ? libraryT('library.bulk.addPlaceholder')
                : libraryT('library.bulk.removePlaceholder')
            }
            className="w-full min-h-touch rounded-md border border-border bg-background px-3 py-2 text-label-lg text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
          />
        </div>

        <ToggleButtonGroup label={libraryT('library.bulk.scopeLabel')}>
          <button
            onClick={() => { setScope('selected') }}
            aria-pressed={scope === 'selected'}
            className={scope === 'selected' ? BAR_TOGGLE_ACTIVE_CLASS : BAR_TOGGLE_INACTIVE_CLASS}
          >
            {libraryT('library.bulk.scopeSelected')}
          </button>
          <button
            onClick={() => { setScope('allFiltered') }}
            aria-pressed={scope === 'allFiltered'}
            className={scope === 'allFiltered' ? BAR_TOGGLE_ACTIVE_CLASS : BAR_TOGGLE_INACTIVE_CLASS}
          >
            {libraryT('library.bulk.scopeAllFiltered', String(filteredIds.length))}
          </button>
        </ToggleButtonGroup>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-label text-ink-soft">
          {libraryT('library.bulk.willAffect', String(affectedCount))}
        </p>
        <div className="flex items-center gap-2">
          {bulkUndoAvailable && (
            <button
              onClick={onUndo}
              className="flex min-h-touch items-center gap-1 rounded-md border border-border bg-background px-3 text-label-lg font-semibold text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              {libraryT('library.bulk.undo')}
            </button>
          )}
          <button
            onClick={onApply}
            disabled={tag === ''}
            className="flex min-h-touch items-center gap-1 rounded-md bg-primary px-3 text-label-lg font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring disabled:opacity-50"
          >
            {libraryT('library.bulk.apply')}
          </button>
        </div>
      </div>
    </section>
  )
}
