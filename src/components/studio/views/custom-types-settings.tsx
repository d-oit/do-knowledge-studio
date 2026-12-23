'use client'

import { useState } from 'react'
import { Plus, Tags, X } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import {
  CUSTOM_FIELD_KINDS,
  CUSTOM_TYPE_TONES,
  MAX_CUSTOM_TYPE_FIELD_LABEL,
  MAX_CUSTOM_TYPE_FIELDS,
  MAX_CUSTOM_TYPE_LABEL,
  MAX_CUSTOM_TYPES,
  type CustomFieldKind,
  type CustomTypeDef,
  type CustomTypeTone,
} from '@/lib/studio/custom-types'
import { getEntityTypeMeta } from '@/lib/studio/entity-types'
import { translate as settingsT } from '@/lib/i18n/messages/settings'

/**
 * Human labels for the tone picker. A Map, not an object: the value is used as
 * a key, and an object lookup by variable is a prototype-injection sink.
 */
const TONE_LABELS = new Map<CustomTypeTone, string>([
  ['saffron', 'Saffron'],
  ['sky', 'Sky'],
  ['clay', 'Clay'],
  ['sage', 'Sage'],
])

/**
 * Lets the user define extra entity types. A type in use cannot be removed:
 * entities would keep the id and fall back to a neutral badge, which reads as
 * data loss even though nothing was deleted.
 */
export const CustomTypesSettings = () => {
  // Partial store mocks in tests may omit the list; the cast makes the
  // fallback visible to the type checker so the `?? []` is not flagged.
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes as CustomTypeDef[] | undefined) ?? []
  const entities = useStudioStore((s) => s.entities)
  const addCustomEntityType = useStudioStore((s) => s.addCustomEntityType)
  const removeCustomEntityType = useStudioStore((s) => s.removeCustomEntityType)
  const addCustomTypeField = useStudioStore((s) => s.addCustomTypeField)
  const removeCustomTypeField = useStudioStore((s) => s.removeCustomTypeField)
  const [label, setLabel] = useState('')
  const [tone, setTone] = useState<CustomTypeTone>('saffron')
  const [error, setError] = useState<string | null>(null)
  const [fieldLabels, setFieldLabels] = useState<Record<string, string>>({})
  const [fieldKinds, setFieldKinds] = useState<Record<string, CustomFieldKind>>({})

  const usageCount = (id: string): number =>
    entities.filter((entity) => entity.type === id).length

  const handleAdd = () => {
    const created = addCustomEntityType(label, tone)
    if (created === null) {
      setError(
        customEntityTypes.length >= MAX_CUSTOM_TYPES
          ? settingsT('settings.customTypes.error.maxTypes', String(MAX_CUSTOM_TYPES))
          : settingsT('settings.customTypes.error.invalidLabel'),
      )
      return
    }
    setLabel('')
    setError(null)
  }

  const handleRemove = (id: string) => {
    if (!removeCustomEntityType(id)) {
      setError(settingsT('settings.customTypes.error.inUse', getEntityTypeMeta(id).label))
      return
    }
    setError(null)
  }

  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <div className="mb-3 flex items-center gap-2">
        <Tags className="h-4 w-4 text-saffron" />
        <h3 className="font-serif text-body-lg font-semibold text-ink">{settingsT('settings.customTypes.title')}</h3>
      </div>
      <p className="mb-4 text-label-lg leading-relaxed text-ink-mute">
        {settingsT('settings.customTypes.description')}
      </p>

      {customEntityTypes.length > 0 && (
        <ul className="mb-4 space-y-2">
          {customEntityTypes.map((def) => {
            const meta = getEntityTypeMeta(def.id)
            const used = usageCount(def.id)
            const fieldLabel = (fieldLabels[def.id] as string | undefined) ?? ''
            const fieldKind = (fieldKinds[def.id] as CustomFieldKind | undefined) ?? 'text'
            const handleAddField = () => {
              const created = addCustomTypeField(def.id, fieldLabel, fieldKind)
              if (created === null) {
                setError(
                  def.fields.length >= MAX_CUSTOM_TYPE_FIELDS
                    ? settingsT('settings.customTypes.error.maxFields', String(MAX_CUSTOM_TYPE_FIELDS))
                    : settingsT('settings.customTypes.error.invalidFieldLabel'),
                )
                return
              }
              setFieldLabels((prev) => ({ ...prev, [def.id]: '' }))
              setError(null)
            }
            return (
              <li
                key={def.id}
                className="rounded-md border border-border px-3 py-2"
              >
                <div className="flex min-h-touch flex-wrap items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                  <span className="text-body-sm font-semibold text-ink">{def.label}</span>
                  <span className="font-mono text-caption text-ink-faint">{def.id}</span>
                  <span className="flex-1" />
                  <span className="text-caption text-ink-mute">
                    {used === 0
                      ? settingsT('settings.customTypes.unused')
                      : settingsT('settings.customTypes.noteCount', String(used))}
                  </span>
                  <button
                    onClick={() => { handleRemove(def.id) }}
                    disabled={used > 0}
                    aria-label={settingsT('settings.customTypes.removeAria', def.label)}
                    title={used > 0
                      ? settingsT('settings.customTypes.removeInUseTitle')
                      : settingsT('settings.customTypes.removeTitle')}
                    className="flex min-h-touch items-center gap-1 rounded-md border border-border px-2.5 text-caption font-medium text-ink-soft transition-colors hover:border-amber-500/60 hover:text-ink focus-ring disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <X className="h-3 w-3" />
                    {settingsT('settings.customTypes.remove')}
                  </button>
                </div>
                {def.fields.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {def.fields.map((field) => (
                      <li
                        key={field.id}
                        className="flex flex-wrap items-center gap-2 rounded bg-muted/40 px-2 py-1"
                      >
                        <span className="text-caption font-semibold text-ink">{field.label}</span>
                        <span className="font-mono text-caption text-ink-faint">{field.id}</span>
                        <span className="rounded bg-background px-1.5 text-caption text-ink-mute">
                          {field.kind}
                        </span>
                        <span className="flex-1" />
                        <button
                          onClick={() => { removeCustomTypeField(def.id, field.id) }}
                          aria-label={settingsT('settings.customTypes.removeFieldAria', field.label, def.label)}
                          className="flex min-h-touch items-center gap-1 rounded border border-border px-2 text-caption font-medium text-ink-soft transition-colors hover:text-ink focus-ring"
                        >
                          <X className="h-3 w-3" />
                          {settingsT('settings.customTypes.remove')}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={`custom-field-${def.id}`}
                      className="mb-1 block text-label font-semibold uppercase tracking-wide text-ink-faint"
                    >
                      {settingsT('settings.customTypes.newField')}
                    </label>
                    <input
                      id={`custom-field-${def.id}`}
                      value={fieldLabel}
                      maxLength={MAX_CUSTOM_TYPE_FIELD_LABEL}
                      onChange={(e) => {
                        setFieldLabels((prev) => ({ ...prev, [def.id]: e.target.value }))
                        setError(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleAddField()
                        }
                      }}
                      placeholder={settingsT('settings.customTypes.fieldPlaceholder')}
                      className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`custom-field-kind-${def.id}`}
                      className="mb-1 block text-label font-semibold uppercase tracking-wide text-ink-faint"
                    >
                      {settingsT('settings.customTypes.kind')}
                    </label>
                    <select
                      id={`custom-field-kind-${def.id}`}
                      value={fieldKind}
                      onChange={(e) => {
                        setFieldKinds((prev) => ({
                          ...prev,
                          [def.id]: e.target.value as CustomFieldKind,
                        }))
                      }}
                      className="min-h-touch rounded-md border border-border bg-background px-2 text-body-sm text-ink focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
                    >
                      {CUSTOM_FIELD_KINDS.map((option) => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    onClick={handleAddField}
                    disabled={fieldLabel.trim() === '' || def.fields.length >= MAX_CUSTOM_TYPE_FIELDS}
                    className="flex min-h-touch items-center gap-1 rounded-md border border-border px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {settingsT('settings.customTypes.addField')}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label
            htmlFor="custom-type-label"
            className="mb-1 block text-label font-semibold uppercase tracking-wide text-ink-faint"
          >
            {settingsT('settings.customTypes.newType')}
          </label>
          <input
            id="custom-type-label"
            value={label}
            maxLength={MAX_CUSTOM_TYPE_LABEL}
            onChange={(e) => {
              setLabel(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleAdd()
              }
            }}
            placeholder={settingsT('settings.customTypes.typePlaceholder')}
            className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
          />
        </div>
        <div>
          <label
            htmlFor="custom-type-tone"
            className="mb-1 block text-label font-semibold uppercase tracking-wide text-ink-faint"
          >
            {settingsT('settings.customTypes.colour')}
          </label>
          <select
            id="custom-type-tone"
            value={tone}
            onChange={(e) => { setTone(e.target.value as CustomTypeTone) }}
            className="min-h-touch rounded-md border border-border bg-background px-2 text-body-sm text-ink focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
          >
            {CUSTOM_TYPE_TONES.map((option) => (
              <option key={option} value={option}>{TONE_LABELS.get(option) ?? option}</option>
            ))}
          </select>
        </div>
        <button
          onClick={handleAdd}
          disabled={label.trim() === '' || customEntityTypes.length >= MAX_CUSTOM_TYPES}
          className="flex min-h-touch items-center gap-1.5 rounded-md bg-primary px-4 text-body-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 focus-ring"
        >
          <Plus className="h-4 w-4" />
          {settingsT('settings.customTypes.addType')}
        </button>
      </div>
      {error !== null && (
        <p role="alert" className="mt-2 text-label-lg text-amber-700 dark:text-amber-400">
          {error}
        </p>
      )}
    </section>
  )
}
