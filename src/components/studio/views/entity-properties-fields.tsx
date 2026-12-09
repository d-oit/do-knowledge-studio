'use client'

import { useStudioStore } from '@/lib/studio/store'
import { MAX_ENTITY_PROPERTY_VALUE } from '@/lib/studio/custom-types'

/**
 * Structured values for the current entity's custom-type fields.
 *
 * Rendered inside `EditorAdvancedFields` so `editor-view.tsx` stays under the
 * 500-line ceiling. Built-in types have no declared fields and render nothing.
 */
export const EntityPropertiesFields = ({
  entityType,
  properties,
  onPropertiesChange,
}: {
  entityType: string
  properties: Record<string, string>
  onPropertiesChange: (next: Record<string, string>) => void
}) => {
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes) ?? []
  const def = customEntityTypes.find((entry) => entry.id === entityType)
  const fields = def?.fields ?? []
  if (!def || fields.length === 0) return null

  const setValue = (fieldId: string, value: string) => {
    const next = { ...properties }
    if (value === '') {
      delete next[fieldId]
    } else {
      next[fieldId] = value.slice(0, MAX_ENTITY_PROPERTY_VALUE)
    }
    onPropertiesChange(next)
  }

  return (
    <div>
      <span className="mb-1 block text-label font-semibold uppercase tracking-wide text-ink-faint">
        {def.label} fields
      </span>
      <div className="space-y-2">
        {fields.map((field) => (
          <div key={field.id}>
            <label
              htmlFor={`entity-property-${field.id}`}
              className="mb-1 block text-label text-ink-soft"
            >
              {field.label}
              <span className="ml-1 font-mono text-caption text-ink-faint">{field.kind}</span>
            </label>
            <input
              id={`entity-property-${field.id}`}
              value={properties[field.id] ?? ''}
              maxLength={MAX_ENTITY_PROPERTY_VALUE}
              onChange={(e) => { setValue(field.id, e.target.value) }}
              placeholder={field.kind === 'date' ? 'YYYY-MM-DD' : `Enter ${field.label.toLowerCase()}…`}
              inputMode={field.kind === 'number' ? 'decimal' : undefined}
              className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
            />
          </div>
        ))}
      </div>
    </div>
  )
}
