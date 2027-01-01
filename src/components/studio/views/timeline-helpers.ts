import { isSameDay, isSameMonth, startOfDay, startOfMonth } from 'date-fns'
import type { CustomTypeDef, CustomTypeField } from '@/lib/studio/custom-types'
import { parsePropertyDate } from '@/lib/studio/property-predicates'
import type { AnyEntityType, Claim, Entity } from '@/lib/studio/types'

/** Which timestamp an entity marker is placed on (Plan 299, #1461). */
export type TimelineDateSource =
  | { kind: 'created' }
  | { kind: 'updated' }
  | { kind: 'property'; typeId: string; fieldId: string }

/**
 * Where a marker's date came from. Claims always carry their own timestamp,
 * which stays visibly distinct from the entity project date the view is
 * switched to — a created-at is never relabelled as a due date.
 */
export type TimelineItemDateSource =
  | 'entry-created'
  | 'entry-updated'
  | 'property'
  | 'claim-created'

/** A single marker on the timeline: an entity or a claim. */
export interface TimelineItem {
  kind: 'entity' | 'claim'
  id: string
  label: string
  /** The date this marker sits on (see {@link TimelineItemDateSource}). */
  date: Date
  /** Which timestamp produced {@link TimelineItem.date}. */
  dateSource: TimelineItemDateSource
  /** Owner entity id — present for claims, used to open the owning entity. */
  entityId?: string
  /** Entity type — present for entity markers, used to render the type icon/badge. */
  entityType?: AnyEntityType
}

/** One day band within a month band, containing its markers (newest first). */
export interface TimelineDay {
  /** Start of the local calendar day. */
  day: Date
  items: TimelineItem[]
}

/** One month band on the timeline, containing day bands (newest first). */
export interface TimelineGroup {
  /** Start of the local calendar month. */
  month: Date
  days: TimelineDay[]
}

/**
 * One timeline: month bands (see {@link TimelineGroup}) plus the entity
 * markers the selected date source could not place.
 *
 * Pure and deterministic — unit-tested in timeline-view.test.tsx and
 * timeline-date-sources.test.ts.
 */
export interface TimelineOptions {
  /** Timestamp entity markers are placed on; created-at by default. */
  dateSource?: TimelineDateSource
}

/** A grouped timeline plus its explicitly-unrecoverable tail. */
export interface TimelinePlan {
  groups: TimelineGroup[]
  /**
   * Entities the selected property source has no usable date for. Sorted by
   * label so the group is stable across renders. Always empty for the
   * created/updated sources.
   */
  undated: UndatedTimelineItem[]
}

/** Builds a Date or null when the raw timestamp string is unparsable. */
const parseTimestamp = (raw: string | undefined | null): Date | null => {
  if (!raw) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

/** The date source every timeline opens on. */
export const DEFAULT_TIMELINE_DATE_SOURCE: TimelineDateSource = { kind: 'created' }

/** Option id of the created-at source. */
export const TIMELINE_CREATED_OPTION_ID = 'created'

/** Option id of the updated-at source. */
export const TIMELINE_UPDATED_OPTION_ID = 'updated'

/** Prefix that keeps a property option id from colliding with a field id. */
const TIMELINE_PROPERTY_OPTION_PREFIX = 'property:'

/** Builds the option id of one property date source. */
export const timelinePropertyOptionId = (fieldId: string): string =>
  `${TIMELINE_PROPERTY_OPTION_PREFIX}${fieldId}`

/**
 * One choice in the date-source control. `field` is present only for property
 * options, so the view can render the field's own label without this module
 * owning user-facing text.
 */
export interface TimelineDateOption {
  id: string
  source: TimelineDateSource
  field?: CustomTypeField
}

/**
 * Date sources a timeline can offer: created at, updated at, then one per
 * `date`-kind field of the active custom type. Text/number/url fields are not
 * dates, so they are never offered as one.
 */
export const listTimelineDateOptions = (
  typeDef: Pick<CustomTypeDef, 'id' | 'fields'> | null | undefined,
): TimelineDateOption[] => {
  const options: TimelineDateOption[] = [
    { id: TIMELINE_CREATED_OPTION_ID, source: { kind: 'created' } },
    { id: TIMELINE_UPDATED_OPTION_ID, source: { kind: 'updated' } },
  ]
  if (typeDef === null || typeDef === undefined) return options
  for (const field of typeDef.fields ?? []) {
    if (field.kind !== 'date') continue
    options.push({
      id: timelinePropertyOptionId(field.id),
      source: { kind: 'property', typeId: typeDef.id, fieldId: field.id },
      field,
    })
  }
  return options
}

/**
 * Resolves a selected option id against the live options. A remembered id
 * whose field or type went away resolves to the created-at default and
 * reports the fallback, so the view can say so instead of showing an empty
 * timeline.
 */
export const resolveTimelineDateSource = (
  optionId: string,
  typeDef: Pick<CustomTypeDef, 'id' | 'fields'> | null | undefined,
): { option: TimelineDateOption; fellBack: boolean } => {
  const options = listTimelineDateOptions(typeDef)
  const match = options.find((option) => option.id === optionId)
  // `options[0]` always exists: created-at is unconditional.
  return match === undefined
    ? { option: options[0] as TimelineDateOption, fellBack: true }
    : { option: match, fellBack: false }
}

/** Resolved date for one entity marker, or null when the source has none. */
const selectEntityDate = (
  entity: Entity,
  source: TimelineDateSource,
): { date: Date; dateSource: TimelineItemDateSource } | null => {
  if (source.kind === 'created') {
    const date = parseTimestamp(entity.createdAt)
    return date === null ? null : { date, dateSource: 'entry-created' }
  }
  if (source.kind === 'updated') {
    const date = parseTimestamp(entity.updatedAt)
    return date === null ? null : { date, dateSource: 'entry-updated' }
  }
  // A property source is scoped to its own type: an entity of another type has
  // no such field, so it is undated rather than silently mis-dated.
  if (entity.type !== source.typeId) return null
  const date = parsePropertyDate(entity.properties?.[source.fieldId])
  return date === null ? null : { date, dateSource: 'property' }
}

/** An entity marker the selected date source cannot place (Plan 299). */
export interface UndatedTimelineItem {
  kind: 'entity'
  id: string
  label: string
  entityType?: AnyEntityType
}

/**
 * Collects entity markers. Under the created/updated sources an unparsable
 * timestamp is skipped (it is corrupt stored data, not a missing date); under
 * a property source the entity is returned as undated so the view can list it
 * instead of letting it disappear.
 */
const collectEntityItems = (
  entities: Entity[],
  source: TimelineDateSource,
): { items: TimelineItem[]; undated: UndatedTimelineItem[] } => {
  const items: TimelineItem[] = []
  const undated: UndatedTimelineItem[] = []
  for (const entity of entities) {
    const resolved = selectEntityDate(entity, source)
    if (resolved === null) {
      if (source.kind !== 'property') continue
      undated.push({
        kind: 'entity',
        id: entity.id,
        label: entity.name,
        entityType: entity.type,
      })
      continue
    }
    items.push({
      kind: 'entity',
      id: entity.id,
      label: entity.name,
      date: resolved.date,
      dateSource: resolved.dateSource,
      entityType: entity.type,
    })
  }
  return { items, undated }
}

/**
 * Collects claim markers. The date is the claim's own createdAt, falling back
 * to the owning entity's createdAt; claims with neither are skipped.
 */
const collectClaimItems = (claims: Claim[], entityById: Map<string, Entity>): TimelineItem[] => {
  const items: TimelineItem[] = []
  for (const claim of claims) {
    // A blank-but-present timestamp (`''`) must fall back to the owning
    // entity just like an absent one — `??` alone would keep the empty string
    // and drop the claim entirely below.
    const claimCreatedAt = claim.createdAt?.trim() ? claim.createdAt : undefined
    const createdAt = claimCreatedAt ?? entityById.get(claim.entityId)?.createdAt
    if (!createdAt) continue
    const date = parseTimestamp(createdAt)
    if (date === null) continue
    items.push({
      kind: 'claim',
      id: claim.id,
      label: claim.statement,
      date,
      dateSource: 'claim-created',
      entityId: claim.entityId,
    })
  }
  return items
}

/** Buckets sorted items into month bands containing day bands (newest first). */
const bucketTimelineItems = (items: TimelineItem[]): TimelineGroup[] => {
  const groups: TimelineGroup[] = []
  let currentMonth: TimelineGroup | undefined
  let currentDay: TimelineDay | undefined

  for (const item of items) {
    if (!currentMonth || !isSameMonth(item.date, currentMonth.month)) {
      currentMonth = { month: startOfMonth(item.date), days: [] }
      groups.push(currentMonth)
      currentDay = undefined
    }
    if (!currentDay || !isSameDay(item.date, currentDay.day)) {
      currentDay = { day: startOfDay(item.date), items: [] }
      currentMonth.days.push(currentDay)
    }
    currentDay.items.push(item)
  }

  return groups
}

/**
 * Groups entities and claims into month bands containing day bands.
 *
 * Entity markers sit on the selected date source (created at by default);
 * claim markers always sit on the claim's own createdAt, falling back to the
 * owning entity's createdAt, and keep an explicit `claim-created` label so a
 * project due date is never mistaken for a claim timestamp. Bands and items
 * are ordered newest first; claims whose entity is unknown and which carry no
 * timestamp are skipped, as are items with unparsable timestamps (persisted
 * claims allow any string).
 */
export const buildTimelinePlan = (
  entities: Entity[],
  claims: Claim[],
  options: TimelineOptions = {},
): TimelinePlan => {
  const entityById = new Map(entities.map((entity) => [entity.id, entity]))
  const collected = collectEntityItems(entities, options.dateSource ?? DEFAULT_TIMELINE_DATE_SOURCE)

  const items = [...collected.items, ...collectClaimItems(claims, entityById)]
  items.sort(
    (a, b) => b.date.getTime() - a.date.getTime() || a.label.localeCompare(b.label),
  )

  return {
    groups: bucketTimelineItems(items),
    undated: [...collected.undated].sort((a, b) => a.label.localeCompare(b.label)),
  }
}

/** Group-only view of {@link buildTimelinePlan}, for callers that need bands. */
export const buildTimelineGroups = (
  entities: Entity[],
  claims: Claim[],
  options: TimelineOptions = {},
): TimelineGroup[] => buildTimelinePlan(entities, claims, options).groups
