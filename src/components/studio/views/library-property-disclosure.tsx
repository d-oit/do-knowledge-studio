'use client'

import type { MouseEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Entity } from '@/lib/studio/types'
import type { CustomTypeField } from '@/lib/studio/custom-types'
import { cn } from '@/lib/utils'
import { translate as libraryT } from '@/lib/i18n/messages/library'

/** Whether a property holds a usable value: present and non-empty. */
const hasPropertyValue = (value: string | undefined): boolean => value !== undefined && value !== ''

/**
 * Renders one property value, distinguishing a missing field ("Not set") from
 * a field that is present but empty ("Empty value") so neither reads as the
 * other (#1338).
 */
const PropertyValue = ({ value }: { value: string | undefined }) => {
  if (value === undefined) return libraryT('library.properties.notSet')
  if (value === '') return libraryT('library.properties.emptyValue')
  return value
}

/**
 * Narrow-width property disclosure (#1338): below the `lg` breakpoint the
 * field columns are hidden, so each row carries a button that reveals labeled
 * values. Keyboard and touch operable, and the accessible name carries a
 * compact summary of how many fields hold values. All clicks are stopped so
 * they never bubble into the row's open-the-editor action.
 */
export const PropertyDisclosure = ({
  entity,
  columns,
  expanded,
  onToggle,
}: {
  entity: Entity
  columns: readonly CustomTypeField[]
  expanded: boolean
  onToggle: () => void
}) => {
  const panelId = `property-values-${entity.id}`
  const filledCount = columns.filter((column) => hasPropertyValue(entity.properties?.[column.id])).length
  const stopPropagation = (event: MouseEvent) => {
    event.stopPropagation()
  }
  return (
    <div className="flex w-full flex-col items-end gap-1" onClick={stopPropagation}>
      <button
        type="button"
        onClick={(event) => {
          stopPropagation(event)
          onToggle()
        }}
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={
          expanded
            ? libraryT('library.properties.hideWithCount', String(filledCount), String(columns.length))
            : libraryT('library.properties.showWithCount', String(filledCount), String(columns.length))
        }
        className="flex min-h-touch min-w-touch items-center gap-1 rounded-md px-2 py-1.5 text-label font-medium text-ink-soft transition-colors hover:text-ink focus-ring"
      >
        <ChevronDown
          aria-hidden="true"
          className={cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-180')}
        />
        {expanded ? libraryT('library.properties.hide') : libraryT('library.properties.show')}
      </button>
      {expanded && (
        <dl
          id={panelId}
          className="w-full min-w-0 rounded-md border border-border bg-muted/30 p-2 text-left"
        >
          {columns.map((column) => (
            <div key={column.id} className="border-b border-border/60 py-1 first:pt-0 last:border-0 last:pb-0">
              <dt className="text-badge font-semibold uppercase tracking-wide text-ink-faint">
                {column.label}
              </dt>
              <dd className="min-w-0 break-words text-body-sm text-ink">
                <PropertyValue value={entity.properties?.[column.id]} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
