'use client'

import { useCallback, useRef, useState } from 'react'
import type { VirtualItem } from '@tanstack/react-virtual'
import { Checkbox } from '@/components/ui/checkbox'
import type { Entity } from '@/lib/studio/types'
import type { CustomTypeField } from '@/lib/studio/custom-types'
import { cn } from '@/lib/utils'
import {
  EntityNameCell,
  formatDate,
  type MatchSignals,
  type RowSelectionProps,
} from './library-entities'
import {
  SCROLL_CONTAINER_CLASS,
  TABLE_ROW_ESTIMATE_PX,
  shouldVirtualize,
  useEntityListVirtualizer,
  useMeasurableHeight,
} from './library-virtualization'
import { PropertyDisclosure } from './library-property-disclosure'
import { translate as libraryT } from '@/lib/i18n/messages/library'

/** Placeholder for an empty property value — visible, never blank space. */
const EMPTY_VALUE_GLYPH = '—'

/** Column headers: name, one per custom field, then the update timestamp. */
const PropertyTableHeader = ({
  columns,
  selecting = false,
}: {
  columns: readonly CustomTypeField[]
  selecting?: boolean
}) => (
  <thead className="sticky top-0 z-10 bg-card">
    <tr className="border-b border-border bg-muted/30 text-left text-label font-semibold uppercase tracking-wide text-ink-faint">
      {selecting && (
        <th scope="col" className="w-10 px-2 py-2.5">
          <span className="sr-only">{libraryT('library.bulk.columnHeader')}</span>
        </th>
      )}
      <th className="px-4 py-2.5">Name</th>
      {columns.map((column) => (
        <th key={column.id} className="hidden px-4 py-2.5 lg:table-cell">
          {column.label}
        </th>
      ))}
      {/* Announced column for the narrow-width disclosure (#1338); hidden on desktop. */}
      <th className="sr-only lg:hidden">Properties</th>
      <th className="px-4 py-2.5 text-right">Updated</th>
    </tr>
  </thead>
)

/** Single property-table row (absolutely positioned in the windowed path). */
const PropertyTableRow = ({
  entity,
  startEdit,
  columns,
  vi,
  measure,
  matchSignals,
  selection,
  expanded,
  onToggleExpanded,
}: {
  entity: Entity
  startEdit: (id: string) => void
  columns: readonly CustomTypeField[]
  vi: VirtualItem | null
  measure?: (node: HTMLTableRowElement | null) => void
  matchSignals?: MatchSignals
  selection?: RowSelectionProps
  expanded: boolean
  onToggleExpanded: () => void
}) => {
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
      {columns.map((column) => (
        <td key={column.id} className="hidden max-w-48 truncate px-4 py-3 text-body-sm text-ink-soft lg:table-cell">
          {entity.properties?.[column.id] ?? EMPTY_VALUE_GLYPH}
        </td>
      ))}
      <td className="w-px px-2 py-3 align-top lg:hidden">
        <PropertyDisclosure
          entity={entity}
          columns={columns}
          expanded={expanded}
          onToggle={onToggleExpanded}
        />
      </td>
      <td className="px-4 py-3 text-right text-label text-ink-faint">
        {formatDate(entity.updatedAt)}
      </td>
    </tr>
  )
}

/**
 * Per-type property table for the library list view. Rendered instead of the
 * generic entity table when the active type filter is a custom type with
 * fields: one column per field, values from each entity's properties.
 */
export const EntityPropertyTable = ({
  entities,
  startEdit,
  typeLabel,
  columns,
  matchSignals,
  selection,
}: {
  entities: Entity[]
  startEdit: (id: string) => void
  typeLabel: string
  columns: readonly CustomTypeField[]
  matchSignals?: MatchSignals
  selection?: RowSelectionProps
}) => {
  // See EntityTable — windowed rows must re-render on scroll, so opt out of
  // the React Compiler's memoization here too (plans/128, issue #699).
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
  // Disclosure state is keyed by stable entity id (#1338): rows that unmount
  // while scrolled out remount with their expanded state intact, and the
  // virtualizer's ResizeObserver re-measures the taller row.
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set<string>())
  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  return (
    <div ref={containerRef} className={cn(SCROLL_CONTAINER_CLASS, 'rounded-lg border border-border bg-card')}>
      <table className="w-full">
        <caption className="sr-only">{typeLabel} entities</caption>
        <PropertyTableHeader columns={columns} selecting={selection?.selecting ?? false} />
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
                  <PropertyTableRow
                    key={entity.id}
                    entity={entity}
                    startEdit={startEdit}
                    columns={columns}
                    vi={vi}
                    measure={measureRow}
                    matchSignals={matchSignals}
                    selection={selection}
                    expanded={expandedIds.has(entity.id)}
                    onToggleExpanded={() => { toggleExpanded(entity.id) }}
                  />
                )
              })
            : entities.map((entity) => (
                <PropertyTableRow
                  key={entity.id}
                  entity={entity}
                  startEdit={startEdit}
                  columns={columns}
                  vi={null}
                  matchSignals={matchSignals}
                  selection={selection}
                  expanded={expandedIds.has(entity.id)}
                  onToggleExpanded={() => { toggleExpanded(entity.id) }}
                />
              ))}
        </tbody>
      </table>
    </div>
  )
}
