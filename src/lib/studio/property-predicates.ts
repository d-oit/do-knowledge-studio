/**
 * Typed predicates over structured custom-type properties (Plan 299, #1461).
 *
 * A predicate names a declared field of the active custom type and a
 * comparison. Values are the entity's stored property strings (custom-type
 * values are always strings — Plan 244), so every comparison goes through a
 * strict parse and an unparsable stored value never matches instead of
 * comparing by accident.
 *
 * Two rules keep the feature honest:
 *
 * - **Nothing is filtered by a predicate that no longer applies.** A field the
 *   active type does not declare, an operator the field's kind does not
 *   support, and a value operator with no value are *dropped with a reason*
 *   ({@link reconcilePropertyPredicates}) so the UI can explain the removal
 *   rather than silently returning zero rows.
 * - **A corrupt stored filter never costs the corpus.** The persisted schema
 *   is a tolerant transform, not a strict array: one malformed predicate
 *   degrades to "no predicate" instead of rejecting the whole persistence
 *   envelope (which would quarantine the user's library).
 *
 * @see ./entity-filter-pipeline for the shared list/timeline filter pipeline.
 */
import { z } from 'zod'
import {
  CUSTOM_TYPE_ID_PATTERN,
  MAX_ENTITY_PROPERTY_VALUE,
  type CustomFieldKind,
  type CustomTypeField,
} from './custom-types'
import type { Entity } from './types'

/** Comparison operators a property predicate can use. */
export const PROPERTY_PREDICATE_OPS = [
  'equals',
  'contains',
  'empty',
  'notEmpty',
  'greaterThan',
  'greaterOrEqual',
  'lessThan',
  'lessOrEqual',
  'before',
  'after',
  'between',
] as const

/** One comparison operator. */
export type PropertyPredicateOp = (typeof PROPERTY_PREDICATE_OPS)[number]

/**
 * Operators offered per declared field kind, in menu order. Exact equality is
 * what a select or boolean field needs (custom types keep their values as
 * strings and declare no separate kind for either), so `equals` is available
 * on every kind and unsupported operators stay out of the menu.
 */
export const PROPERTY_OPS_BY_KIND: Record<CustomFieldKind, readonly PropertyPredicateOp[]> = {
  text: ['equals', 'contains', 'empty', 'notEmpty'],
  number: [
    'equals',
    'greaterThan',
    'greaterOrEqual',
    'lessThan',
    'lessOrEqual',
    'between',
    'empty',
    'notEmpty',
  ],
  date: ['equals', 'before', 'after', 'between', 'empty', 'notEmpty'],
  url: ['equals', 'contains', 'empty', 'notEmpty'],
}

/**
 * Operators offered for one field kind.
 *
 * An exhaustive switch over the closed `CustomFieldKind` union, so every call
 * site is a static property read instead of a `Record[kind]` dynamic index
 * (Codacy `detect-object-injection`; agents-docs/GIT-WORKFLOW.md, Codacy merge
 * gate). A new field kind fails `pnpm run typecheck` until it is mapped here.
 */
export const propertyOpsForKind = (kind: CustomFieldKind): readonly PropertyPredicateOp[] => {
  switch (kind) {
    case 'text':
      return PROPERTY_OPS_BY_KIND.text
    case 'number':
      return PROPERTY_OPS_BY_KIND.number
    case 'date':
      return PROPERTY_OPS_BY_KIND.date
    case 'url':
      return PROPERTY_OPS_BY_KIND.url
  }
}

/** Operators that need no comparison value. */
const VALUELESS_OPS: ReadonlySet<PropertyPredicateOp> = new Set(['empty', 'notEmpty'])

/** Most property predicates one filter may hold. */
export const MAX_PROPERTY_PREDICATES = 12

/** Longest accepted property field id (mirrors `CustomTypeFieldSchema`). */
const MAX_PROPERTY_FIELD_ID_LENGTH = 64

/** A `yyyy-mm-dd` date-only string, parsed as a local calendar day. */
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** Zod schema for one property predicate (shape only, no applicability). */
export const PropertyPredicateSchema = z.object({
  field: z.string().min(1).max(MAX_PROPERTY_FIELD_ID_LENGTH).regex(CUSTOM_TYPE_ID_PATTERN),
  op: z.enum(PROPERTY_PREDICATE_OPS),
  value: z.string().max(MAX_ENTITY_PROPERTY_VALUE).optional(),
  valueTo: z.string().max(MAX_ENTITY_PROPERTY_VALUE).optional(),
})

/** One comparison against a declared property field. */
export type PropertyPredicate = z.infer<typeof PropertyPredicateSchema>

/** Why a predicate could not be applied to the active type. */
export type PredicateRejection = 'unknown-field' | 'operator-not-supported' | 'missing-value'

/** A predicate that was removed, with the reason the UI explains. */
export interface DroppedPredicate {
  predicate: PropertyPredicate
  reason: PredicateRejection
}

/** Result of matching predicates against one type's declared fields. */
export interface ReconciledPredicates {
  retained: PropertyPredicate[]
  dropped: DroppedPredicate[]
}

/** True when a stored property value carries no content. */
export const isBlankPropertyValue = (raw: string | undefined): boolean =>
  raw === undefined || raw.trim() === ''

/**
 * Parses a stored property value as a finite number, or `null` when it is not
 * numeric. A blank value parses to `null` rather than `0`, so "unset" never
 * compares as zero.
 */
export const parsePropertyNumber = (raw: string | undefined): number | null => {
  if (isBlankPropertyValue(raw)) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : null
}

/** Builds a local calendar day at the given hour offset from midnight. */
const localDay = (date: Date, hours: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours)

/** Start of the local calendar day a date falls on. */
const startOfLocalDay = (date: Date): Date => localDay(date, 0)

/**
 * Start of the local calendar day after the one a date falls on. The oversized
 * `getDate()` rolls over on month and year ends, which is exactly what a
 * calendar step needs.
 */
const startOfNextLocalDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)

/**
 * Last millisecond of the local calendar day a date falls on.
 *
 * Calendar arithmetic, never "midnight plus one day": a local day lasts 23 or
 * 25 hours when a DST transition falls on it, so a fixed day would reach an
 * hour into the next one (and match records that are not due yet) or stop an
 * hour early (and hide records that are).
 */
const endOfLocalDay = (date: Date): Date => new Date(startOfNextLocalDay(date).getTime() - 1)

/**
 * Parses a stored or typed date value.
 *
 * A `yyyy-mm-dd` value is a *calendar day*, not an instant: it is parsed
 * through its parts, so `2026-03-15` is March 15 locally in every timezone
 * (`new Date('2026-03-15')` would be UTC midnight and shift a day west of
 * Greenwich). Anything else is parsed as a full timestamp.
 */
export const parsePropertyDate = (raw: string | undefined): Date | null => {
  if (isBlankPropertyValue(raw)) return null
  const trimmed = (raw as string).trim()
  if (DATE_ONLY_PATTERN.test(trimmed)) {
    const [year, month, day] = trimmed.split('-').map(Number)
    const parsed = new Date(year, month - 1, day)
    // `new Date(2026, 1, 31)` silently rolls into March, which would make an
    // impossible stored date compare as a nearby real one. Reject it instead.
    const rolledOver = parsed.getMonth() !== month - 1 || parsed.getDate() !== day
    return Number.isNaN(parsed.getTime()) || rolledOver ? null : parsed
  }
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/** Formats a date as a `yyyy-mm-dd` local calendar day. */
const formatDateOnly = (date: Date): string =>
  [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')

/** Relative date ranges the property filter offers as one-click presets. */
export const DATE_RANGE_PRESETS = ['today', 'this-month'] as const

/** A named relative date range. */
export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number]

/** Inclusive `yyyy-mm-dd` bounds a preset resolves to, relative to `now`. */
export const dateRangeForPreset = (
  preset: DateRangePreset,
  now: Date = new Date(),
): { from: string; to: string } => {
  if (preset === 'today') {
    const today = formatDateOnly(now)
    return { from: today, to: today }
  }
  const first = new Date(now.getFullYear(), now.getMonth(), 1)
  // Day 0 of the next month is the last day of this one.
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { from: formatDateOnly(first), to: formatDateOnly(last) }
}

/** True when the predicate carries every value its operator compares. */
const hasRequiredValues = (predicate: PropertyPredicate): boolean => {
  if (VALUELESS_OPS.has(predicate.op)) return true
  if (isBlankPropertyValue(predicate.value)) return false
  if (predicate.op === 'between') return !isBlankPropertyValue(predicate.valueTo)
  return true
}

/**
 * Validates a stored predicate list, dropping invalid entries, duplicate
 * field ids (first occurrence wins) and anything past the cap.
 *
 * Deliberately total: this runs on hydration and on import, where the input is
 * hostile and a dropped filter entry is recoverable while a rejected envelope
 * is not.
 */
export const sanitizePropertyPredicates = (value: unknown): PropertyPredicate[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: PropertyPredicate[] = []
  for (const entry of value) {
    const parsed = PropertyPredicateSchema.safeParse(entry)
    if (!parsed.success) continue
    const { field, op, value: raw, valueTo } = parsed.data
    if (seen.has(field)) continue
    seen.add(field)
    result.push({
      field,
      op,
      ...(raw !== undefined ? { value: raw.trim().slice(0, MAX_ENTITY_PROPERTY_VALUE) } : {}),
      ...(valueTo !== undefined ? { valueTo: valueTo.trim().slice(0, MAX_ENTITY_PROPERTY_VALUE) } : {}),
    })
    if (result.length === MAX_PROPERTY_PREDICATES) break
  }
  return result
}

/** Persistence/import schema: tolerate anything, never reject the envelope. */
export const PropertyPredicatesSchema = z.unknown().transform(sanitizePropertyPredicates)

/** Indexes declared fields by id; an empty map means "no custom type active". */
const indexFields = (fields: readonly CustomTypeField[] | null | undefined): Map<string, CustomTypeField> =>
  new Map((fields ?? []).map((field) => [field.id, field]))

/**
 * Splits a predicate list into the ones the given fields can answer and the
 * ones they cannot, naming a reason for every removal.
 */
export const reconcilePropertyPredicates = (
  predicates: readonly PropertyPredicate[],
  fields: readonly CustomTypeField[] | null | undefined,
): ReconciledPredicates => {
  const byId = indexFields(fields)
  const retained: PropertyPredicate[] = []
  const dropped: DroppedPredicate[] = []
  for (const predicate of predicates) {
    const field = byId.get(predicate.field)
    if (field === undefined) {
      dropped.push({ predicate, reason: 'unknown-field' })
      continue
    }
    if (!propertyOpsForKind(field.kind).includes(predicate.op)) {
      dropped.push({ predicate, reason: 'operator-not-supported' })
      continue
    }
    if (!hasRequiredValues(predicate)) {
      dropped.push({ predicate, reason: 'missing-value' })
      continue
    }
    retained.push(predicate)
  }
  return { retained, dropped }
}

/** Case-insensitive text comparison shared by `equals` and `contains`. */
const matchesText = (raw: string | undefined, predicate: PropertyPredicate): boolean => {
  if (isBlankPropertyValue(raw)) return false
  const stored = (raw as string).trim().toLowerCase()
  const wanted = (predicate.value ?? '').trim().toLowerCase()
  return predicate.op === 'contains' ? stored.includes(wanted) : stored === wanted
}

/** Numeric comparison; a non-numeric stored or typed value matches nothing. */
const matchesNumber = (raw: string | undefined, predicate: PropertyPredicate): boolean => {
  const stored = parsePropertyNumber(raw)
  const wanted = parsePropertyNumber(predicate.value)
  if (stored === null || wanted === null) return false
  switch (predicate.op) {
    case 'equals':
      return stored === wanted
    case 'greaterThan':
      return stored > wanted
    case 'greaterOrEqual':
      return stored >= wanted
    case 'lessThan':
      return stored < wanted
    case 'lessOrEqual':
      return stored <= wanted
    case 'between': {
      const upper = parsePropertyNumber(predicate.valueTo)
      return upper === null ? false : stored >= wanted && stored <= upper
    }
    default:
      return false
  }
}

/**
 * Date comparison at calendar-day granularity: equality, ordering, and ranges
 * all compare local days, so a stored timestamp on the same day as a date-only
 * bound is neither before nor after it.
 */
const matchesDate = (raw: string | undefined, predicate: PropertyPredicate): boolean => {
  const stored = parsePropertyDate(raw)
  const wanted = parsePropertyDate(predicate.value)
  if (stored === null || wanted === null) return false
  const storedDay = startOfLocalDay(stored).getTime()
  const wantedDay = startOfLocalDay(wanted).getTime()
  switch (predicate.op) {
    case 'equals':
      return storedDay === wantedDay
    case 'before':
      return storedDay < wantedDay
    case 'after':
      return storedDay > wantedDay
    case 'between': {
      const upper = parsePropertyDate(predicate.valueTo)
      if (upper === null) return false
      return storedDay >= wantedDay && stored.getTime() <= endOfLocalDay(upper).getTime()
    }
    default:
      return false
  }
}

/** Applies one already-reconciled predicate to a stored property value. */
const matchesOne = (
  raw: string | undefined,
  field: CustomTypeField,
  predicate: PropertyPredicate,
): boolean => {
  if (predicate.op === 'empty') return isBlankPropertyValue(raw)
  if (predicate.op === 'notEmpty') return !isBlankPropertyValue(raw)
  if (field.kind === 'number') return matchesNumber(raw, predicate)
  if (field.kind === 'date') return matchesDate(raw, predicate)
  return matchesText(raw, predicate)
}

/**
 * True when the entity satisfies every predicate (AND).
 *
 * A predicate naming a field the given list does not declare is skipped, not
 * failed: callers reconcile first, and a stale predicate must never be the
 * reason a record silently disappears.
 */
export const entityMatchesPropertyPredicates = (
  entity: Entity,
  predicates: readonly PropertyPredicate[],
  fields: readonly CustomTypeField[] | null | undefined,
): boolean => {
  if (predicates.length === 0) return true
  const byId = indexFields(fields)
  for (const predicate of predicates) {
    const field = byId.get(predicate.field)
    if (field === undefined) continue
    if (!matchesOne(entity.properties?.[field.id], field, predicate)) return false
  }
  return true
}
