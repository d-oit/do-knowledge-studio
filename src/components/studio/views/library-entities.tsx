import { useCallback, useMemo, useRef } from 'react'
import type { VirtualItem } from '@tanstack/react-virtual'
import { Clock } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import type { Entity } from '@/lib/studio/types'
import { getEntityTypeMeta } from '@/lib/studio/entity-types'
import { EntityIcon } from '../entity-type-icon'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/lib/studio/use-reduced-motion'
import type { RankSignal } from '@/lib/search/fusion'
import { matchSignalLabel } from './library-semantic-search'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import {
  SCROLL_CONTAINER_CLASS,
  TABLE_ROW_ESTIMATE_PX,
  GRID_ROW_ESTIMATE_PX,
  chunkBy,
  shouldVirtualize,
  useColumnCount,
  useEntityListVirtualizer,
  useMeasurableHeight,
} from './library-virtualization'

/** Retriever signals per entity id, shown as a text badge on each hybrid hit. */
export type MatchSignals = ReadonlyMap<string, readonly RankSignal[]>

/**
 * Selection-mode plumbing passed down to rows (#1342). The selected set is
 * owned by the store, so a virtualized scroll, layout switch, or re-sort
 * cannot lose it: rows only read it and request toggles.
 */
export interface RowSelectionProps {
  /** Whether rows render as selectable instead of opening the editor. */
  selecting: boolean
  /** Currently selected entity ids. */
  selectedIds: ReadonlySet<string>
  /** Toggles one entity in the selection. */
  onToggleSelect: (id: string) => void
}

/** Text badge naming the retrievers that ranked a hybrid result. */
export const MatchSignalBadge = ({ signals }: { signals: readonly RankSignal[] }) => {
  const label = matchSignalLabel(signals)
  if (label === null) return null
  return (
    <span className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0 text-badge font-medium text-ink-soft">
      {label}
    </span>
  )
}

/** Shared date formatter/row plumbing for the library tables (grid, list, per-type). */
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** Formats an ISO timestamp as a short date (e.g. "Jun 15"). */
export const formatDate = (iso: string): string => dateFormatter.format(new Date(iso))

/** Entry motion timings for eager entity cards. */
const GRID_CARD_ANIMATION_DURATION_MS = 250
const GRID_CARD_STAGGER_DELAY_MS = 30
const GRID_CARD_MAX_STAGGER_DELAY_MS = 300


/** Single entity card with an optional CSS entrance animation. */
const GridCard = ({
  entity,
  startEdit,
  index,
  animate,
  matchSignals,
  selection,
}: {
  entity: Entity
  startEdit: (id: string) => void
  index: number
  animate: boolean
  matchSignals?: MatchSignals
  selection?: RowSelectionProps
}) => {
  const meta = getEntityTypeMeta(entity.type)
  const signals = matchSignals?.get(entity.id)
  const selecting = selection?.selecting ?? false
  const toggleSelect = () => { selection?.onToggleSelect(entity.id) }
  const style = animate
    ? {
        animationDuration: `${GRID_CARD_ANIMATION_DURATION_MS}ms`,
        animationDelay: `${Math.min(
          index * GRID_CARD_STAGGER_DELAY_MS,
          GRID_CARD_MAX_STAGGER_DELAY_MS,
        )}ms`,
      }
    : undefined
  const cardClass = cn(
    'group flex flex-col rounded-lg border border-border bg-card p-4 text-left transition-all hover:border-saffron/30 hover:shadow-md hover-lift focus-ring',
    animate && 'animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none',
    selecting && 'cursor-pointer',
  )
  const cardBody = (
    <>
      <div className="mb-3 flex items-center justify-between gap-1">
        {selecting ? (
          <Checkbox
            checked={selection?.selectedIds.has(entity.id) ?? false}
            onCheckedChange={toggleSelect}
            onClick={(event) => event.stopPropagation()}
            aria-label={libraryT('library.bulk.rowCheckboxLabel', entity.name)}
            className="min-h-touch min-w-touch"
          />
        ) : (
          <div className={cn('flex h-9 w-9 items-center justify-center rounded-md', meta.bg, meta.text)}>
            <EntityIcon type={entity.type} className="h-4 w-4" />
          </div>
        )}
        <div className="flex items-center gap-1.5">
          {signals !== undefined && <MatchSignalBadge signals={signals} />}
          <span className="text-caption font-semibold uppercase tracking-wide text-ink-faint">
            {meta.label}
          </span>
        </div>
      </div>
      <h3 className="mb-1.5 font-serif text-body-lg font-semibold leading-snug text-ink group-hover:text-saffron-deep">
        {entity.name}
      </h3>
      <p className="line-clamp-3 flex-1 text-label-lg leading-relaxed text-ink-mute">
        {entity.description}
      </p>
      <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5">
        <div className="flex flex-wrap gap-1">
          {entity.tags.slice(0, 2).map((t) => (
            <span
              key={t}
              className="rounded-full bg-muted px-1.5 py-0 text-badge font-medium text-ink-faint"
            >
              #{t}
            </span>
          ))}
          {entity.tags.length > 2 && (
            <span className="text-badge text-ink-faint">+{entity.tags.length - 2}</span>
          )}
        </div>
        <div className="flex items-center gap-1 text-caption text-ink-faint">
          <Clock className="h-2.5 w-2.5" />
          {formatDate(entity.updatedAt)}
        </div>
      </div>
    </>
  )
  // Selection mode turns the card into a label for the row checkbox: native
  // label→control activation gives click and keyboard (Tab + Space) toggling
  // without a nested interactive element (#1342, plan 264 finding 14).
  if (selecting) {
    return (
      <label style={style} className={cardClass}>
        {cardBody}
      </label>
    )
  }
  return (
    <button onClick={() => { startEdit(entity.id) }} style={style} className={cardClass}>
      {cardBody}
    </button>
  )
}

/** Grid of entity cards with staggered CSS entrance animation. */
export const EntityGrid = ({
  entities,
  startEdit,
  matchSignals,
  selection,
}: {
  entities: Entity[]
  startEdit: (id: string) => void
  matchSignals?: MatchSignals
  selection?: RowSelectionProps
}) => {
  // The virtualizer drives re-renders from DOM measurements (scroll/resize),
  // which the React Compiler's auto-memoization does not track — opt out so
  // windowed rows keep mounting on scroll (see plans/128, issue #699).
  'use no memo'
  const reducedMotion = useReducedMotion()
  const containerRef = useRef<HTMLDivElement>(null)
  const hasHeight = useMeasurableHeight(containerRef)
  const virtualize = shouldVirtualize(hasHeight, entities.length)
  const columns = useColumnCount()
  const rows = useMemo(() => chunkBy(entities, columns), [entities, columns])
  const virtualizer = useEntityListVirtualizer(
    rows.length,
    () => containerRef.current,
    () => GRID_ROW_ESTIMATE_PX,
  )

  const animate = !virtualize && !reducedMotion
  // Stable ref callback so React does not detach/reattach (and re-measure)
  // the row on every render.
  const measureRow = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) virtualizer.measureElement(node)
    },
    [virtualizer],
  )

  if (!virtualize) {
    return (
      <div ref={containerRef} className={SCROLL_CONTAINER_CLASS}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {entities.map((e, i) => (
            <GridCard
              key={e.id}
              entity={e}
              startEdit={startEdit}
              index={i}
              animate={animate}
              matchSignals={matchSignals}
              selection={selection}
            />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div ref={containerRef} className={SCROLL_CONTAINER_CLASS}>
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((vi) => {
          // Defensive: skip if the chunked rows state lags the virtual range
          // (vi.index can reference a row the re-chunked array no longer has).
          if (vi.index >= rows.length) return null
          const rowEntities = rows[vi.index]
          return (
            <div
              key={vi.key}
              data-index={vi.index}
              ref={measureRow}
              style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${vi.start}px)`,
            }}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {rowEntities.map((e) => (
                <GridCard
                  key={e.id}
                  entity={e}
                  startEdit={startEdit}
                  index={0}
                  animate={false}
                  matchSignals={matchSignals}
                  selection={selection}
                />
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}



/** Column headers for the entity table — extracted to keep EntityTable's JSX shallow. */
const EntityTableHeader = ({ selecting = false }: { selecting?: boolean }) => (
  <thead className="sticky top-0 z-10 bg-card">
    <tr className="border-b border-border bg-muted/30 text-left text-label font-semibold uppercase tracking-wide text-ink-faint">
      {selecting && (
        <th scope="col" className="w-10 px-2 py-2.5">
          <span className="sr-only">{libraryT('library.bulk.columnHeader')}</span>
        </th>
      )}
      <th className="px-4 py-2.5">Name</th>
      <th className="hidden px-4 py-2.5 sm:table-cell">Type</th>
      <th className="hidden px-4 py-2.5 lg:table-cell">Tags</th>
      <th className="px-4 py-2.5 text-right">Updated</th>
    </tr>
  </thead>
)

/** Name cell for an entity table row (icon + truncated name/description). */
export const EntityNameCell = ({
  entity,
  onOpen,
  signals,
  interactive = true,
}: {
  entity: Entity
  onOpen: () => void
  signals?: readonly RankSignal[]
  /** False in selection mode: the cell is plain content, not a nested button (#1342). */
  interactive?: boolean
}) => {
  const meta = getEntityTypeMeta(entity.type)
  const cellContent = (
    <>
      <div className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded', meta.bg, meta.text)}>
        <EntityIcon type={entity.type} className="h-3.5 w-3.5" />
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-body-sm font-semibold text-ink group-hover:text-saffron-deep">
            {entity.name}
          </span>
          {signals !== undefined && <MatchSignalBadge signals={signals} />}
        </div>
        <div className="truncate text-label text-ink-mute">{entity.description}</div>
      </div>
    </>
  )
  if (!interactive) {
    return (
      <td className="px-4 py-3">
        <div className="flex w-full items-center gap-2.5">{cellContent}</div>
      </td>
    )
  }
  return (
    <td className="px-4 py-3">
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation()
          onOpen()
        }}
        aria-label={libraryT('library.openEntity', entity.name)}
        className="flex w-full min-h-touch items-center gap-2.5 rounded text-left focus-ring"
      >
        {cellContent}
      </button>
    </td>
  )
}

/** Single table row (absolutely positioned in the windowed path). */
const TableRow = ({
  entity,
  startEdit,
  vi,
  measure,
  matchSignals,
  selection,
}: {
  entity: Entity
  startEdit: (id: string) => void
  vi: VirtualItem | null
  measure?: (node: HTMLTableRowElement | null) => void
  matchSignals?: MatchSignals
  selection?: RowSelectionProps
}) => {
  const meta = getEntityTypeMeta(entity.type)
  const signals = matchSignals?.get(entity.id)
  const openEntity = () => { startEdit(entity.id) }
  const selecting = selection?.selecting ?? false
  const toggleSelect = () => { selection?.onToggleSelect(entity.id) }
  return (
    <tr
      onClick={selecting ? toggleSelect : openEntity}
      data-index={vi?.index}
      ref={measure}
      style={
        vi
          ? {
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${vi.start}px)`,
            }
          : undefined
      }
      className="group cursor-pointer border-b border-border last:border-0 transition-colors hover:bg-muted/30"
    >
      {selecting && (
        <td className="w-10 px-2 py-2 align-middle">
          <Checkbox
            checked={selection?.selectedIds.has(entity.id) ?? false}
            onCheckedChange={toggleSelect}
            onClick={(event) => event.stopPropagation()}
            aria-label={libraryT('library.bulk.rowCheckboxLabel', entity.name)}
            className="min-h-touch min-w-touch"
          />
        </td>
      )}
      <EntityNameCell entity={entity} onOpen={openEntity} signals={signals} interactive={!selecting} />
      <td className="hidden px-4 py-3 sm:table-cell">
        <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium', meta.bg, meta.text)}>
          {meta.label}
        </span>
      </td>
      <td className="hidden px-4 py-3 lg:table-cell">
        <div className="flex flex-wrap gap-1">
          {entity.tags.slice(0, 3).map((t) => (
            <span
              key={t}
              className="rounded-full bg-muted px-1.5 py-0 text-caption text-ink-faint"
            >
              #{t}
            </span>
          ))}
        </div>
      </td>
      <td className="px-4 py-3 text-right text-label text-ink-faint">
        {formatDate(entity.updatedAt)}
      </td>
    </tr>
  )
}

/** Table of entity rows for the library list view. */
export const EntityTable = ({
  entities,
  startEdit,
  matchSignals,
  selection,
}: {
  entities: Entity[]
  startEdit: (id: string) => void
  matchSignals?: MatchSignals
  selection?: RowSelectionProps
}) => {
  // See EntityGrid — windowed rows must re-render on scroll, so opt out of the
  // React Compiler's memoization here too (plans/128, issue #699).
  'use no memo'
  const containerRef = useRef<HTMLDivElement>(null)
  const hasHeight = useMeasurableHeight(containerRef)
  const virtualize = shouldVirtualize(hasHeight, entities.length)
  const virtualizer = useEntityListVirtualizer(
    entities.length,
    () => containerRef.current,
    () => TABLE_ROW_ESTIMATE_PX,
  )
  // Stable ref callback so rows are not re-measured on every render.
  const measureRow = useCallback(
    (node: HTMLTableRowElement | null) => {
      if (node) virtualizer.measureElement(node)
    },
    [virtualizer],
  )

  return (
    <div ref={containerRef} className={cn(SCROLL_CONTAINER_CLASS, 'rounded-lg border border-border bg-card')}>
      <table className="w-full">
        <caption className="sr-only">Library entities</caption>
        <EntityTableHeader selecting={selection?.selecting ?? false} />
        <tbody
          style={
            virtualize ? { position: 'relative', height: virtualizer.getTotalSize() } : undefined
          }
        >
          {virtualize
            ? virtualizer.getVirtualItems().map((vi) => {
                // Defensive: skip if the list shrinks between renders (the
                // virtual range can briefly reference old indices).
                if (vi.index >= entities.length) return null
                const entity = entities[vi.index]
                return (
                  <TableRow
                    key={entity.id}
                    entity={entity}
                    startEdit={startEdit}
                    vi={vi}
                    measure={measureRow}
                    matchSignals={matchSignals}
                    selection={selection}
                  />
                )
              })
            : entities.map((e) => (
                <TableRow
                  key={e.id}
                  entity={e}
                  startEdit={startEdit}
                  vi={null}
                  matchSignals={matchSignals}
                  selection={selection}
                />
              ))}
        </tbody>
      </table>
    </div>
  )
}

