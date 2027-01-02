/**
 * One predicate pipeline for every entity list (Plan 299, #1461).
 *
 * The Library and the Timeline show the same corpus under the same filters.
 * Before this module each surface applied `tagQuery` and `hasDescriptionOnly`
 * inline and knew nothing about structured properties, so a property filter
 * could only ever have been a second implementation that drifted. Both views
 * now build their predicate from {@link buildEntityFilter} and ask
 * `passes(entity)`, which keeps the list, the result count, the active-filter
 * badge, and the saved-view round trip on one definition.
 *
 * Type filtering is deliberately *not* here: it already lives in the search
 * path (`useFilteredEntities`) and in the timeline's own type scope, and this
 * module's job is the facets layered on top of a type-scoped list.
 */
import type { CustomTypeDef, CustomTypeField } from './custom-types'
import {
  entityMatchesPropertyPredicates,
  reconcilePropertyPredicates,
  type DroppedPredicate,
  type PropertyPredicate,
} from './property-predicates'
import type { Entity } from './types'

/** Facet controls shared by every entity list. */
export interface EntityFilterFacets {
  /** Substring matched against entity tags, case-insensitively. */
  tagQuery: string
  /** Hide entities whose description is blank. */
  hasDescriptionOnly: boolean
  /** Structured property comparisons for the active custom type. */
  propertyPredicates: readonly PropertyPredicate[]
}

/** Facets that match everything; frozen so no view can mutate the default. */
export const EMPTY_ENTITY_FILTER_FACETS: EntityFilterFacets = Object.freeze({
  tagQuery: '',
  hasDescriptionOnly: false,
  propertyPredicates: Object.freeze([]) as readonly PropertyPredicate[],
})

/** A compiled filter: the facets that apply plus the ones they drop. */
export interface EntityFilter {
  /** Predicates the active type can answer; the subset actually enforced. */
  propertyPredicates: PropertyPredicate[]
  /** Predicates the active type cannot answer, each with a reason. */
  droppedPropertyPredicates: DroppedPredicate[]
  /** Active facet controls (tag, description toggle, each kept predicate). */
  activeCount: number
  /** True when the entity satisfies every active facet. */
  passes: (entity: Entity) => boolean
}

/** Normalizes the tag facet the way both views always have. */
const normalizeTagQuery = (tagQuery: string): string => tagQuery.trim().toLowerCase()

/** Matches the tag facet: no query matches everything, else any tag contains it. */
const matchesTagQuery = (entity: Entity, tag: string): boolean =>
  tag === '' || entity.tags.some((candidate) => candidate.toLowerCase().includes(tag))

/**
 * Compiles facets against the active custom type's declared fields.
 *
 * Predicates the type cannot answer are returned in
 * {@link EntityFilter.droppedPropertyPredicates} and are **ignored** while
 * matching: a stale filter reports itself instead of hiding records.
 */
export const buildEntityFilter = (
  facets: EntityFilterFacets,
  activeFields: readonly CustomTypeField[] | null | undefined,
): EntityFilter => {
  const tag = normalizeTagQuery(facets.tagQuery)
  const { retained, dropped } = reconcilePropertyPredicates(facets.propertyPredicates, activeFields)
  const activeCount = (tag === '' ? 0 : 1) + (facets.hasDescriptionOnly ? 1 : 0) + retained.length
  return {
    propertyPredicates: retained,
    droppedPropertyPredicates: dropped,
    activeCount,
    passes: (entity) =>
      matchesTagQuery(entity, tag) &&
      (!facets.hasDescriptionOnly || entity.description.trim().length > 0) &&
      entityMatchesPropertyPredicates(entity, retained, activeFields),
  }
}

/** Filtering result for a list, keeping input order. */
export interface EntityFilterOutcome {
  entities: Entity[]
  droppedPropertyPredicates: DroppedPredicate[]
}

/** Applies the shared facets to a list, preserving its order. */
export const applyEntityFilterFacets = (
  entities: readonly Entity[],
  facets: EntityFilterFacets,
  activeFields: readonly CustomTypeField[] | null | undefined,
): EntityFilterOutcome => {
  const filter = buildEntityFilter(facets, activeFields)
  return {
    entities: entities.filter((entity) => filter.passes(entity)),
    droppedPropertyPredicates: filter.droppedPropertyPredicates,
  }
}

/**
 * Declared fields of the active type, or `null` when the filter is on `all`,
 * a built-in type, or a custom type that declares no fields. Every consumer
 * resolves "which fields can this filter compare" through here, so the store,
 * the Library, the Timeline, and the saved-view mapping cannot disagree.
 */
export const resolveActivePropertyFields = (
  typeFilter: string,
  customTypes: readonly Pick<CustomTypeDef, 'id' | 'fields'>[],
): CustomTypeField[] | null => {
  if (typeFilter === 'all') return null
  const def = customTypes.find((candidate) => candidate.id === typeFilter)
  const fields = def?.fields ?? []
  return fields.length === 0 ? null : [...fields]
}

/** Predicates kept after a type change, plus the field ids it removed. */
export interface ActiveTypeReconciliation {
  propertyPredicates: PropertyPredicate[]
  droppedFields: string[]
}

/**
 * Strips the predicates the newly selected type cannot answer, preserving
 * order. Called by the type-change and field-deletion store actions, so a
 * predicate never outlives the field it compares.
 */
export const reconcileForActiveType = (
  predicates: readonly PropertyPredicate[],
  typeFilter: string,
  customTypes: readonly Pick<CustomTypeDef, 'id' | 'fields'>[],
): ActiveTypeReconciliation => {
  const fields = resolveActivePropertyFields(typeFilter, customTypes)
  const { retained, dropped } = reconcilePropertyPredicates(predicates, fields)
  return {
    propertyPredicates: retained,
    droppedFields: [...new Set(dropped.map((entry) => entry.predicate.field))],
  }
}
