import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { VirtualItem } from '@tanstack/react-virtual'
import { Clock } from 'lucide-react'
import type { Entity } from '@/lib/studio/types'
import { getEntityTypeMeta } from '@/lib/studio/entity-types'
import { EntityIcon } from '../entity-type-icon'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/lib/studio/use-reduced-motion'
import { readBreakpointPx } from '@/lib/studio/breakpoints'
import type { RankSignal } from '@/lib/search/fusion'
import { matchSignalLabel } from './library-semantic-search'

/** Retriever signals per entity id, shown as a text badge on each hybrid hit. */
export type MatchSignals = ReadonlyMap<string, readonly RankSignal[]>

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

/** Above this entity count the list/grid switches to windowed rendering (plans/122). */
const VIRTUALIZE_THRESHOLD = 64
/** Estimated table row height (px) before measurement. */
export const TABLE_ROW_ESTIMATE_PX = 56
/** Estimated grid row height (px) before measurement. */
const GRID_ROW_ESTIMATE_PX = 150
/** Rows rendered above and below the visible window. */
const VIRTUAL_OVERSCAN = 8
/** Entry motion timings for eager entity cards. */
const GRID_CARD_ANIMATION_DURATION_MS = 250
const GRID_CARD_STAGGER_DELAY_MS = 30
const GRID_CARD_MAX_STAGGER_DELAY_MS = 300

/**
 * Whether to use windowed rendering. Requires a measurable container (real
 * browser layout) and a list large enough to justify it — jsdom tests stay on
 * the eager path since clientHeight is always 0 there.
 */
export const shouldVirtualize = (hasMeasurableHeight: boolean, count: number): boolean =>
  hasMeasurableHeight && count > VIRTUALIZE_THRESHOLD

/** Tracks whether the scroll container reports a real (non-zero) height. */
export const useMeasurableHeight = (ref: RefObject<HTMLElement | null>): boolean => {
  const [hasHeight, setHasHeight] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    let observer: ResizeObserver | null = null
    if (el) {
      const update = () => { setHasHeight(el.clientHeight > 0) }
      update()
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(update)
        observer.observe(el)
      }
    }
    return () => {
      observer?.disconnect()
    }
  }, [ref])
  return hasHeight
}


/** Tracks the responsive grid column count (1 / 2 / 3) matching the CSS breakpoints. */
const useColumnCount = (): number => {
  const [columns, setColumns] = useState(1)
  useLayoutEffect(() => {
    // jsdom has no matchMedia — tests stay on the single-column eager path.
    let mqTwo: MediaQueryList | null = null
    let mqThree: MediaQueryList | null = null
    const update = () => {
      if (mqThree && mqTwo) setColumns(mqThree.matches ? 3 : mqTwo.matches ? 2 : 1)
    }
    if (typeof window.matchMedia === 'function') {
      const smPx = readBreakpointPx('--breakpoint-sm')
      const lgPx = readBreakpointPx('--breakpoint-lg')
      if (smPx !== null && lgPx !== null) {
        mqTwo = window.matchMedia(`(min-width: ${smPx}px)`)
        mqThree = window.matchMedia(`(min-width: ${lgPx}px)`)
        update()
        mqTwo.addEventListener('change', update)
        mqThree.addEventListener('change', update)
      }
    }
    return () => {
      mqTwo?.removeEventListener('change', update)
      mqThree?.removeEventListener('change', update)
    }
  }, [])
  return columns
}

/**
 * Windowed row state for a list/grid container.
 *
 * Isolates the @tanstack/react-virtual call so React Compiler skips only this
 * hook (the virtualizer returns un-memoizable functions by design) and the
 * calling components stay compiler-friendly.
 */
export const useEntityListVirtualizer = (count: number, getScrollElement: () => HTMLDivElement | null, estimateSize: () => number) => {
  // tanstack/react-virtual returns un-memoizable functions by design, so React
  // Compiler skips this hook; isolating the call here keeps the consuming
  // components compiler-friendly (see plans/123).
  'use no memo'
  /* eslint-disable react-hooks/incompatible-library */
  return useVirtualizer({
    count,
    getScrollElement,
    estimateSize,
    overscan: VIRTUAL_OVERSCAN,
  })
  /* eslint-enable react-hooks/incompatible-library */
}

/** Splits items into fixed-size chunks (grid rows for virtualization). */
const chunkBy = <T,>(items: T[], size: number): T[][] => {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/** Scroll container shared by grid and list when windowed rendering is active. */
export const SCROLL_CONTAINER_CLASS = 'max-h-[65vh] overflow-auto'


/** Single entity card with an optional CSS entrance animation. */
const GridCard = ({
  entity,
  startEdit,
  index,
  animate,
  matchSignals,
}: {
  entity: Entity
  startEdit: (id: string) => void
  index: number
  animate: boolean
  matchSignals?: MatchSignals
}) => {
  const meta = getEntityTypeMeta(entity.type)
  const signals = matchSignals?.get(entity.id)
  return (
    <button
      onClick={() => { startEdit(entity.id) }}
      style={
        animate
          ? {
              animationDuration: `${GRID_CARD_ANIMATION_DURATION_MS}ms`,
              animationDelay: `${Math.min(
                index * GRID_CARD_STAGGER_DELAY_MS,
                GRID_CARD_MAX_STAGGER_DELAY_MS,
              )}ms`,
            }
          : undefined
      }
      className={cn(
        'group flex flex-col rounded-lg border border-border bg-card p-4 text-left transition-all hover:border-saffron/30 hover:shadow-md hover-lift focus-ring',
        animate && 'animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none',
      )}
    >
      <div className="mb-3 flex items-center justify-between gap-1">
        <div className={cn('flex h-9 w-9 items-center justify-center rounded-md', meta.bg, meta.text)}>
          <EntityIcon type={entity.type} className="h-4 w-4" />
        </div>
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
    </button>
  )
}

/** Grid of entity cards with staggered CSS entrance animation. */
export const EntityGrid = ({
  entities,
  startEdit,
  matchSignals,
}: {
  entities: Entity[]
  startEdit: (id: string) => void
  matchSignals?: MatchSignals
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
const EntityTableHeader = () => (
  <thead className="sticky top-0 z-10 bg-card">
    <tr className="border-b border-border bg-muted/30 text-left text-label font-semibold uppercase tracking-wide text-ink-faint">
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
}: {
  entity: Entity
  onOpen: () => void
  signals?: readonly RankSignal[]
}) => {
  const meta = getEntityTypeMeta(entity.type)
  return (
    <td className="px-4 py-3">
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation()
          onOpen()
        }}
        aria-label={`Open ${entity.name}`}
        className="flex w-full min-h-touch items-center gap-2.5 rounded text-left focus-ring"
      >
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
}: {
  entity: Entity
  startEdit: (id: string) => void
  vi: VirtualItem | null
  measure?: (node: HTMLTableRowElement | null) => void
  matchSignals?: MatchSignals
}) => {
  const meta = getEntityTypeMeta(entity.type)
  const signals = matchSignals?.get(entity.id)
  const openEntity = () => { startEdit(entity.id) }
  return (
    <tr
      onClick={openEntity}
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
      <EntityNameCell entity={entity} onOpen={openEntity} signals={signals} />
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
}: {
  entities: Entity[]
  startEdit: (id: string) => void
  matchSignals?: MatchSignals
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
        <EntityTableHeader />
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
                />
              ))}
        </tbody>
      </table>
    </div>
  )
}

