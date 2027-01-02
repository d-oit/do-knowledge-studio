/**
 * Custom entity type slice (Plan 242 Wave 3, slice 1).
 *
 * Every write re-syncs the runtime type registry, so the editor picker, badges,
 * and library filters reflect the change immediately and after a reload.
 */
import {
  CUSTOM_TYPE_ID_PATTERN,
  MAX_CUSTOM_TYPES,
  MAX_CUSTOM_TYPE_FIELDS,
  customTypeFieldId,
  customTypeId,
  toEntityTypeDef,
  type CustomFieldKind,
  type CustomTypeDef,
  type CustomTypeTone,
} from '../custom-types'
import { syncCustomEntityTypes } from '../entity-types'
import { reconcileForActiveType } from '../entity-filter-pipeline'
import type { StudioState } from '../store-types'
import type { AnyEntityType } from '../types'
import type { PropertyPredicate } from '../property-predicates'
import type { StudioSlice } from './slice-types'

/** Keys owned by the custom-type slice. */
export type CustomTypesSlice = Pick<
  StudioState,
  | 'customEntityTypes'
  | 'addCustomEntityType'
  | 'removeCustomEntityType'
  | 'addCustomTypeField'
  | 'removeCustomTypeField'
>

/** Re-registers every persisted type after a list change. */
const sync = (defs: CustomTypeDef[]): void => {
  syncCustomEntityTypes(defs.map(toEntityTypeDef))
}

/**
 * Property-filter state after a definition change (Plan 299): a predicate whose
 * field no longer exists is removed and named, so deleting a field can never
 * leave a comparison that silently hides every record. The notice is rewritten
 * on every definition change, so one that drops nothing also clears the notice
 * the previous change left behind.
 */
const propertyFilterAfterDefinitionChange = (
  predicates: readonly PropertyPredicate[],
  typeFilter: AnyEntityType | 'all',
  defs: CustomTypeDef[],
): Pick<StudioState, 'propertyPredicates' | 'droppedPropertyPredicateFields'> => {
  const reconciled = reconcileForActiveType(predicates, typeFilter, defs)
  return {
    propertyPredicates: reconciled.propertyPredicates,
    droppedPropertyPredicateFields: reconciled.droppedFields,
  }
}

/** Builds the custom-type slice of the studio store. */
export const createCustomTypesSlice: StudioSlice<CustomTypesSlice> = (set, get) => ({
  customEntityTypes: [],

  addCustomEntityType: (label, tone: CustomTypeTone = 'saffron') => {
    const trimmed = label.trim()
    const current = get().customEntityTypes
    if (trimmed === '' || current.length >= MAX_CUSTOM_TYPES) return null
    const base = customTypeId(trimmed)
    if (base === '' || !CUSTOM_TYPE_ID_PATTERN.test(base)) return null
    const taken = new Set(current.map((def) => def.id))
    let id = base
    let suffix = 2
    while (taken.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    const next = [...current, { id, label: trimmed, tone, fields: [], createdAt: new Date().toISOString() }]
    set({ customEntityTypes: next })
    sync(next)
    get().pushHistory()
    return id
  },

  removeCustomEntityType: (id) => {
    const current = get().customEntityTypes
    if (!current.some((def) => def.id === id)) return false
    // Types in use keep their id on entities; removing the definition would
    // silently relabel those notes to a neutral badge, so refuse instead.
    if (get().entities.some((entity) => entity.type === id)) return false
    const next = current.filter((def) => def.id !== id)
    set({
      customEntityTypes: next,
      ...propertyFilterAfterDefinitionChange(get().propertyPredicates, get().typeFilter, next),
    })
    sync(next)
    get().pushHistory()
    return true
  },

  addCustomTypeField: (typeId, label, kind: CustomFieldKind = 'text') => {
    const current = get().customEntityTypes
    const def = current.find((entry) => entry.id === typeId)
    if (!def) return null
    const trimmed = label.trim()
    if (trimmed === '') return null
    const existingFields = def.fields ?? []
    if (existingFields.length >= MAX_CUSTOM_TYPE_FIELDS) return null
    const base = customTypeFieldId(trimmed)
    if (base === '' || !CUSTOM_TYPE_ID_PATTERN.test(base)) return null
    const taken = new Set(existingFields.map((field) => field.id))
    let id = base
    let suffix = 2
    while (taken.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    const next = current.map((entry) =>
      entry.id === typeId
        ? { ...entry, fields: [...(entry.fields ?? []), { id, label: trimmed, kind }] }
        : entry,
    )
    set({ customEntityTypes: next })
    sync(next)
    get().pushHistory()
    return id
  },

  removeCustomTypeField: (typeId, fieldId) => {
    const current = get().customEntityTypes
    const def = current.find((entry) => entry.id === typeId)
    if (!def || !(def.fields ?? []).some((field) => field.id === fieldId)) return false
    const next = current.map((entry) =>
      entry.id === typeId
        ? { ...entry, fields: (entry.fields ?? []).filter((field) => field.id !== fieldId) }
        : entry,
    )
    set({
      customEntityTypes: next,
      ...propertyFilterAfterDefinitionChange(get().propertyPredicates, get().typeFilter, next),
    })
    sync(next)
    get().pushHistory()
    return true
  },
})
