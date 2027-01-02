'use client'

import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import { resolveActivePropertyFields } from '@/lib/studio/entity-filter-pipeline'
import {
  DATE_RANGE_PRESETS,
  dateRangeForPreset,
  propertyOpsForKind,
  reconcilePropertyPredicates,
  type DateRangePreset,
  type PropertyPredicate,
  type PropertyPredicateOp,
} from '@/lib/studio/property-predicates'
import type { CustomTypeDef, CustomTypeField } from '@/lib/studio/custom-types'
import { cn } from '@/lib/utils'
import { translate as libraryT, type LibraryMessageKey } from '@/lib/i18n/messages/library'

/**
 * Structured property filter rows (Plan 299, #1461).
 *
 * One row per field the active custom type declares: the operator menu comes
 * from the field's kind (a number has no `contains`, a date has no
 * `greaterThan`), so the UI can only build predicates the core registry can
 * evaluate. Every write goes through the store's validated
 * `addPropertyPredicate`/`removePropertyPredicate` actions, which also clear
 * the "removed by a type change" notice.
 */

/**
 * Operator → copy key.
 *
 * An exhaustive switch, not a `Record` lookup: keying a call by a data value is
 * a dynamic property access (Codacy `detect-object-injection`) even though the
 * key set is closed, and the sanctioned fix is to make every call site static
 * (agents-docs/GIT-WORKFLOW.md, Codacy merge gate). The declared return type
 * with no `default` arm keeps exhaustiveness the compiler's problem — a new
 * operator fails `pnpm run typecheck` until it has copy.
 */
const operatorLabelKey = (op: PropertyPredicateOp): LibraryMessageKey => {
  switch (op) {
    case 'equals':
      return 'library.advanced.properties.op.equals'
    case 'contains':
      return 'library.advanced.properties.op.contains'
    case 'empty':
      return 'library.advanced.properties.op.empty'
    case 'notEmpty':
      return 'library.advanced.properties.op.notEmpty'
    case 'greaterThan':
      return 'library.advanced.properties.op.greaterThan'
    case 'greaterOrEqual':
      return 'library.advanced.properties.op.greaterOrEqual'
    case 'lessThan':
      return 'library.advanced.properties.op.lessThan'
    case 'lessOrEqual':
      return 'library.advanced.properties.op.lessOrEqual'
    case 'before':
      return 'library.advanced.properties.op.before'
    case 'after':
      return 'library.advanced.properties.op.after'
    case 'between':
      return 'library.advanced.properties.op.between'
  }
}

/** Preset → copy key; an exhaustive switch for the same reason as above. */
const presetLabelKey = (preset: DateRangePreset): LibraryMessageKey => {
  switch (preset) {
    case 'today':
      return 'library.advanced.properties.preset.today'
    case 'this-month':
      return 'library.advanced.properties.preset.thisMonth'
  }
}

/** Operators that compare against nothing. */
const VALUELESS_OPS: ReadonlySet<string> = new Set(['empty', 'notEmpty'])

/** Operators that need a second bound. */
const RANGE_OPS: ReadonlySet<string> = new Set(['between'])

/** Shared empty lists so selector fallbacks keep a stable identity. */
const NO_CUSTOM_TYPES: readonly CustomTypeDef[] = []
const NO_PREDICATES: readonly PropertyPredicate[] = []

/** Shared input styling, matching the tag filter next to these rows. */
const INPUT_CLASS =
  'min-h-touch rounded-md border border-border bg-background px-2 py-1 text-label-lg text-ink focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30'

/** The three selections one row holds before they become a predicate. */
interface RowDraft {
  op: PropertyPredicateOp | ''
  value: string
  valueTo: string
}

/** True when the draft holds every value its operator compares. */
const isCompleteDraft = ({ op, value, valueTo }: RowDraft): boolean => {
  if (op === '') return false
  if (VALUELESS_OPS.has(op)) return true
  if (value.trim() === '') return false
  return !RANGE_OPS.has(op) || valueTo.trim() !== ''
}

/** Builds the predicate the draft describes, or null when nothing applies. */
const draftToPredicate = (field: CustomTypeField, draft: RowDraft): PropertyPredicate | null => {
  if (draft.op === '') return null
  return {
    field: field.id,
    op: draft.op,
    ...(VALUELESS_OPS.has(draft.op) ? {} : { value: draft.value }),
    ...(RANGE_OPS.has(draft.op) ? { valueTo: draft.valueTo } : {}),
  }
}

/** One declared field's operator + value controls. */
const PropertyFieldRow = ({
  field,
  predicate,
}: {
  field: CustomTypeField
  predicate: PropertyPredicate | undefined
}) => {
  const addPropertyPredicate = useStudioStore((s) => s.addPropertyPredicate)
  const removePropertyPredicate = useStudioStore((s) => s.removePropertyPredicate)
  const storedOp = predicate?.op ?? ''
  // The row keeps its own draft so choosing an operator immediately reveals the
  // value box, before the selection is complete enough to store. An incomplete
  // draft is never written as a filter, so it can never hide records.
  const [draft, setDraft] = useState<RowDraft | null>(null)
  // A field with no stored operator has nothing to show. This also covers the
  // row clearing its own incomplete draft, so blanking the value box returns the
  // row to "no filter" instead of displaying a comparison the store dropped.
  useEffect(() => {
    if (storedOp === '') setDraft(null)
  }, [storedOp])

  const current: RowDraft = draft ?? {
    op: storedOp,
    value: predicate?.value ?? '',
    valueTo: predicate?.valueTo ?? '',
  }

  /**
   * Stores the draft when it is complete, or clears the field's predicate.
   *
   * An incomplete draft (no operator, or a comparison value still empty) drops
   * whatever comparison this field held: the row would otherwise keep filtering
   * by a value the input no longer shows.
   */
  const update = (next: RowDraft) => {
    setDraft(next)
    if (!isCompleteDraft(next)) {
      removePropertyPredicate(field.id)
      return
    }
    const built = draftToPredicate(field, next)
    if (built !== null) addPropertyPredicate(built)
  }

  const applyPreset = (preset: DateRangePreset) => {
    const range = dateRangeForPreset(preset)
    const next: RowDraft = { op: 'between', value: range.from, valueTo: range.to }
    setDraft(next)
    addPropertyPredicate({ field: field.id, op: 'between', value: range.from, valueTo: range.to })
  }

  const showValue = current.op !== '' && !VALUELESS_OPS.has(current.op)
  const showUpper = RANGE_OPS.has(current.op)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-20 text-label-lg font-medium text-ink-soft">{field.label}</span>
      <select
        value={current.op}
        onChange={(event) => {
          update({ ...current, op: event.target.value as PropertyPredicateOp | '' })
        }}
        aria-label={libraryT('library.advanced.properties.operatorLabel', field.label)}
        className={INPUT_CLASS}
      >
        <option value="">{libraryT('library.advanced.properties.none')}</option>
        {propertyOpsForKind(field.kind).map((candidate) => (
          <option key={candidate} value={candidate}>
            {libraryT(operatorLabelKey(candidate))}
          </option>
        ))}
      </select>

      {showValue && (
        <input
          type={field.kind === 'date' ? 'date' : field.kind === 'number' ? 'number' : 'text'}
          value={current.value}
          onChange={(event) => {
            update({ ...current, value: event.target.value })
          }}
          aria-label={libraryT('library.advanced.properties.valueLabel', field.label)}
          className={cn(INPUT_CLASS, 'w-32')}
        />
      )}

      {showUpper && (
        <>
          <span className="text-label text-ink-faint">
            {libraryT('library.advanced.properties.rangeSeparator')}
          </span>
          <input
            type={field.kind === 'date' ? 'date' : field.kind === 'number' ? 'number' : 'text'}
            value={current.valueTo}
            onChange={(event) => {
              update({ ...current, valueTo: event.target.value })
            }}
            aria-label={libraryT('library.advanced.properties.valueToLabel', field.label)}
            className={cn(INPUT_CLASS, 'w-32')}
          />
        </>
      )}

      {field.kind === 'date' &&
        DATE_RANGE_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              applyPreset(preset)
            }}
            aria-label={libraryT(
              'library.advanced.properties.presetLabel',
              field.label,
              libraryT(presetLabelKey(preset)),
            )}
            className="rounded border border-border px-2 text-label text-ink-mute transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
          >
            {libraryT(presetLabelKey(preset))}
          </button>
        ))}

      {predicate !== undefined && (
        <button
          type="button"
          onClick={() => {
            setDraft(null)
            removePropertyPredicate(field.id)
          }}
          aria-label={libraryT('library.advanced.properties.clearField', field.label)}
          className="flex min-h-touch min-w-touch items-center justify-center rounded text-ink-faint transition-colors hover:text-ink focus-ring"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

/** Field labels of the removed predicates, resolved across every known type. */
const describeDroppedFields = (
  fieldIds: readonly string[],
  customTypes: readonly { fields?: readonly CustomTypeField[] }[],
): string => {
  const labelById = new Map<string, string>()
  for (const def of customTypes) {
    for (const field of def.fields ?? []) {
      if (!labelById.has(field.id)) labelById.set(field.id, field.label)
    }
  }
  return fieldIds.map((id) => labelById.get(id) ?? id).join(', ')
}

/** Property-front of the advanced filters panel; renders nothing for a plain type. */
export const LibraryPropertyFilters = () => {
  const typeFilter = useStudioStore((s) => s.typeFilter) ?? 'all'
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes) ?? NO_CUSTOM_TYPES
  const predicates = useStudioStore((s) => s.propertyPredicates) ?? NO_PREDICATES
  const droppedFields = useStudioStore((s) => s.droppedPropertyPredicateFields) ?? []

  const fields = useMemo(
    () => resolveActivePropertyFields(typeFilter, customEntityTypes),
    [typeFilter, customEntityTypes],
  )
  // A stored predicate can also outlive its field through an import or a peer
  // sync, where no store action observed the change. Those are reported here
  // too — the pipeline ignores them, so without this notice the list would
  // simply look bigger than the filter badge claims.
  const unanswerableFields = useMemo(() => {
    if (predicates.length === 0) return []
    return reconcilePropertyPredicates(predicates, fields)
      .dropped.filter((entry) => entry.reason !== 'missing-value')
      .map((entry) => entry.predicate.field)
  }, [predicates, fields])

  const removedFields = [...new Set([...droppedFields, ...unanswerableFields])]
  const notice =
    removedFields.length === 0 ? null : (
      <p role="status" className="w-full text-caption text-ink-mute">
        {libraryT(
          'library.advanced.properties.dropped',
          describeDroppedFields(removedFields, customEntityTypes),
        )}
      </p>
    )

  if (fields === null) return notice

  const byField = new Map(predicates.map((predicate) => [predicate.field, predicate]))

  return (
    <fieldset className="w-full rounded-md border border-border bg-background/60 p-2">
      <legend className="px-1 text-label font-semibold uppercase tracking-wide text-ink-faint">
        {libraryT('library.advanced.properties.legend')}
      </legend>
      <div className="flex flex-col gap-2">
        {fields.map((field) => (
          <PropertyFieldRow key={field.id} field={field} predicate={byField.get(field.id)} />
        ))}
      </div>
      {notice !== null && <div className="mt-2">{notice}</div>}
    </fieldset>
  )
}
