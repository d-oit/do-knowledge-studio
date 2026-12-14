'use client'

import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import type { Ref } from 'react'
import { format } from 'date-fns'
import { CalendarDays, Clock, FileText, Filter, Quote, X } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import { getEntityTypeMeta, type EntityTypeMeta } from '@/lib/studio/entity-types'
import { listTypeFilterOptions } from '@/lib/studio/entity-types'
import { cn } from '@/lib/utils'
import type { AnyEntityType } from '@/lib/studio/types'
import { translate } from '@/lib/i18n/messages/timeline'
import { EntityIcon } from '../entity-type-icon'
import { ViewEmptyState, ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
import { buildTimelineGroups, type TimelineGroup, type TimelineItem } from './timeline-helpers'
import { TypeFilterButtons } from './type-filter-buttons'

/** Total number of markers inside a month band, used for the count badge. */
const monthItemCount = (group: TimelineGroup): number =>
  group.days.reduce((sum, day) => sum + day.items.length, 0)

/** Leading icon for a timeline row: entity-type icon or a claim quote glyph. */
const RowIcon = ({ entityType, meta }: { entityType?: AnyEntityType; meta: EntityTypeMeta | null }) => (
  <span
    className={cn(
      'flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
      meta ? cn(meta.bg, meta.text) : 'bg-muted text-ink-faint',
    )}
  >
    {meta && entityType ? (
      <EntityIcon type={entityType} className="h-4 w-4" />
    ) : (
      <Quote className="h-4 w-4" />
    )}
  </span>
)

/** Trailing type badge on a timeline row (claim rows render the claim label). */
const RowTypeBadge = ({ meta }: { meta: EntityTypeMeta | null }) =>
  meta ? (
    <span
      className={cn(
        'shrink-0 rounded px-1.5 py-0 text-badge font-semibold uppercase tracking-wide',
        meta.bg,
        meta.text,
      )}
    >
      {meta.label}
    </span>
  ) : (
    <span className="shrink-0 rounded border border-border px-1.5 py-0 text-badge font-semibold uppercase tracking-wide text-ink-faint">
      {translate('timeline.claimBadge')}
    </span>
  )

/**
 * Empty state for an active type filter that excludes every entry (#1339):
 * names the filtered type and offers to clear the shared filter, distinct
 * from a genuinely empty corpus. `actionRef` lets the view move focus to the
 * stable clear action when the timeline transitions to zero results.
 */
const TimelineFilteredEmptyState = ({
  typeLabel,
  onClearFilter,
  actionRef,
}: {
  typeLabel: string
  onClearFilter: () => void
  actionRef: Ref<HTMLButtonElement>
}) => (
  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-saffron-soft">
      <Filter aria-hidden="true" className="h-6 w-6 text-saffron" />
    </div>
    <h3 className="font-serif text-lg font-semibold text-ink">
      {translate('timeline.filteredEmpty.title', typeLabel)}
    </h3>
    <p className="mx-auto mt-1 max-w-sm text-body-sm text-ink-mute">
      {translate('timeline.filteredEmpty.body', typeLabel)}
    </p>
    <button
      ref={actionRef}
      type="button"
      onClick={onClearFilter}
      className="mt-4 flex min-h-touch items-center gap-1.5 rounded-md bg-primary px-4 text-body-sm font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring"
    >
      <X aria-hidden="true" className="h-4 w-4" />
      {translate('timeline.filteredEmpty.action')}
    </button>
  </div>
)

/**
 * Single interactive timeline row — an entity or claim marker.
 * Pure presentational component with stable props (memoized).
 */
const TimelineRow = memo(function TimelineRow({
  item,
  onOpen,
}: {
  item: TimelineItem
  onOpen: (item: TimelineItem) => void
}) {
  const entityType = item.entityType
  const meta = entityType ? getEntityTypeMeta(entityType) : null
  return (
    <li>
      <button
        onClick={() => { onOpen(item) }}
        aria-label={translate('timeline.openItem', item.label)}
        className="group flex w-full items-center gap-3 rounded-md border border-border bg-card px-3 py-2 text-left transition-colors hover:border-saffron/40 hover:bg-saffron-soft/40 focus-ring"
      >
        <RowIcon entityType={entityType} meta={meta} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body-sm font-medium text-ink group-hover:text-saffron-deep">
            {item.label}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-label text-ink-faint">
          <Clock className="h-3 w-3" />
          {format(item.date, translate('timeline.timeFormat'))}
        </span>
        <RowTypeBadge meta={meta} />
      </button>
    </li>
  )
})

/**
 * Temporal view (N2): entities and claims grouped into month bands with day
 * bands, newest first. Clicking an entity marker opens the entity; clicking a
 * claim marker hands off to the shared claims navigation, landing on that
 * exact claim in its owning note (#1343). Mobile-first, design tokens only,
 * semantic list structure.
 */
export const TimelineView = () => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const startEdit = useStudioStore((s) => s.startEdit)
  const openClaimsList = useStudioStore((s) => s.openClaimsList)
  const startNew = useStudioStore((s) => s.startNew)
  // Shared with the library: one persisted type filter across both views.
  const typeFilter = useStudioStore((s) => s.typeFilter) ?? 'all'
  const setTypeFilter = useStudioStore((s) => s.setTypeFilter)
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes) ?? []

  const entityById = useMemo(() => new Map(entities.map((entity) => [entity.id, entity])), [entities])
  // Claims carry no type of their own: they follow their owning entity.
  const visibleEntities = typeFilter === 'all' ? entities : entities.filter((entity) => entity.type === typeFilter)
  const visibleClaims =
    typeFilter === 'all'
      ? claims
      : claims.filter((claim) => entityById.get(claim.entityId)?.type === typeFilter)

  const groups = useMemo(
    () => buildTimelineGroups(visibleEntities, visibleClaims),
    [visibleEntities, visibleClaims],
  )

  // A genuinely empty corpus and a filter that excludes everything are
  // different dead ends (#1339): only the former invites entity creation.
  const corpusEmpty = entities.length === 0 && claims.length === 0
  const filterZeroResults = typeFilter !== 'all' && !corpusEmpty && groups.length === 0
  const filteredTypeLabel =
    listTypeFilterOptions(customEntityTypes).find((option) => option.id === typeFilter)?.label ??
    typeFilter
  const totalItemCount = groups.reduce((sum, group) => sum + monthItemCount(group), 0)

  // Moving focus lands keyboard and screen-reader users on the stable clear
  // action when a filter change empties the timeline; the status region
  // announces the refreshed count. Transitions only — no focus steal on mount.
  const clearFilterRef = useRef<HTMLButtonElement>(null)
  const zeroResultHistory = useRef<'initial' | 'had-results' | 'zero'>('initial')
  useEffect(() => {
    if (filterZeroResults && zeroResultHistory.current === 'had-results') {
      clearFilterRef.current?.focus()
    }
    zeroResultHistory.current = filterZeroResults ? 'zero' : 'had-results'
  }, [filterZeroResults])

  const handleOpen = useCallback(
    (item: TimelineItem) => {
      // Claims hand off through the shared claims-list navigation (#1343):
      // the library claims list opens on the target and hops to the owning
      // note with the exact claim focused. Entity markers open as before.
      if (item.kind === 'claim') {
        openClaimsList({ claimId: item.id })
        return
      }
      // startEdit opens the entity in the editor (sets editingEntityId and
      // the editor view) but only when the entity still exists — a deleted
      // marker stays on the timeline instead of landing on a blank editor.
      startEdit(item.id)
    },
    [openClaimsList, startEdit],
  )

  /** Clears the shared type filter so Library reflects it too (#1339). */
  const clearTypeFilter = useCallback(() => {
    setTypeFilter('all')
  }, [setTypeFilter])

  return (
    <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-5xl')}>
      <ViewHeader
        icon={CalendarDays}
        title={translate('timeline.title')}
        subtitle={translate('timeline.subtitle')}
      />

      {/* Type filter — shared with the library view */}
      <div className="mb-5">
        <TypeFilterButtons value={typeFilter} onChange={setTypeFilter} customTypes={customEntityTypes} />
      </div>

      {/* Refreshed marker count, announced politely on every filter change. */}
      <p role="status" aria-live="polite" className="sr-only">
        {translate('timeline.itemCountAnnouncement', String(totalItemCount))}
      </p>

      {/* An empty corpus always yields zero groups, so one creation-prompt
          branch covers both it and the undated-corpus edge (#1339). */}
      {filterZeroResults ? (
        <TimelineFilteredEmptyState
          typeLabel={filteredTypeLabel}
          onClearFilter={clearTypeFilter}
          actionRef={clearFilterRef}
        />
      ) : groups.length === 0 ? (
        <ViewEmptyState
          icon={CalendarDays}
          title={translate('timeline.empty.title')}
          body={translate('timeline.empty.body')}
          actionLabel={translate('timeline.empty.action')}
          actionIcon={FileText}
          onAction={() => { startNew() }}
        />
      ) : (
        <ol className="relative space-y-8 border-l border-border pl-5">
          {groups.map((group) => (
            <li key={group.month.toISOString()}>
              <h2 className="mb-3 flex flex-wrap items-baseline gap-2 font-serif text-lg font-semibold text-ink">
                {format(group.month, translate('timeline.monthFormat'))}
                <span className="font-sans text-badge font-semibold uppercase tracking-wide text-ink-faint">
                  {translate('timeline.itemCount', String(monthItemCount(group)))}
                </span>
              </h2>
              <ol className="space-y-3">
                {group.days.map((day) => (
                  <li key={day.day.toISOString()}>
                    <h3 className="mb-1.5 text-label-lg font-semibold uppercase tracking-[0.14em] text-ink-faint">
                      {format(day.day, translate('timeline.dayFormat'))}
                    </h3>
                    <ol className="space-y-1.5">
                      {day.items.map((item) => (
                        <TimelineRow key={`${item.kind}-${item.id}`} item={item} onOpen={handleOpen} />
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}