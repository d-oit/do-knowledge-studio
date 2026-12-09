'use client'

import { listTypeFilterOptions } from '@/lib/studio/entity-types'
import type { CustomTypeDef } from '@/lib/studio/custom-types'
import type { AnyEntityType } from '@/lib/studio/types'
import { cn } from '@/lib/utils'
import { ToggleButtonGroup } from '../ui/shared-primitives'

/**
 * Type filter button group shared by the library and timeline views. Both
 * views read the same persisted `typeFilter`, so a filter set in one view
 * still applies in the other — including custom types with their labels.
 */
export const TypeFilterButtons = ({
  value,
  onChange,
  customTypes,
}: {
  value: AnyEntityType | 'all'
  onChange: (next: AnyEntityType | 'all') => void
  customTypes: readonly Pick<CustomTypeDef, 'id' | 'label'>[]
}) => (
  <ToggleButtonGroup label="Filter by type">
    {listTypeFilterOptions(customTypes).map((option) => (
      <button
        key={option.id}
        onClick={() => { onChange(option.id) }}
        aria-pressed={value === option.id}
        className={cn(
          'rounded min-h-touch min-w-touch px-2.5 text-label-lg font-medium transition-colors focus-ring',
          value === option.id
            ? 'bg-primary text-primary-foreground shadow-sm'
            : 'text-ink-mute hover:text-ink',
        )}
      >
        {option.label}
      </button>
    ))}
  </ToggleButtonGroup>
)
