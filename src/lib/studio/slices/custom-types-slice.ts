/**
 * Custom entity type slice (Plan 242 Wave 3, slice 1).
 *
 * Every write re-syncs the runtime type registry, so the editor picker, badges,
 * and library filters reflect the change immediately and after a reload.
 */
import {
  MAX_CUSTOM_TYPES,
  customTypeId,
  toEntityTypeDef,
  type CustomTypeDef,
  type CustomTypeTone,
} from '../custom-types'
import { syncCustomEntityTypes } from '../entity-types'
import type { StudioState } from '../store-types'
import type { StudioSlice } from './slice-types'

/** Keys owned by the custom-type slice. */
export type CustomTypesSlice = Pick<
  StudioState,
  'customEntityTypes' | 'addCustomEntityType' | 'removeCustomEntityType'
>

/** Re-registers every persisted type after a list change. */
const sync = (defs: CustomTypeDef[]): void => {
  syncCustomEntityTypes(defs.map(toEntityTypeDef))
}

/** Builds the custom-type slice of the studio store. */
export const createCustomTypesSlice: StudioSlice<CustomTypesSlice> = (set, get) => ({
  customEntityTypes: [],

  addCustomEntityType: (label, tone: CustomTypeTone = 'saffron') => {
    const trimmed = label.trim()
    const current = get().customEntityTypes
    if (trimmed === '' || current.length >= MAX_CUSTOM_TYPES) return null
    const base = customTypeId(trimmed)
    if (base === '') return null
    const taken = new Set(current.map((def) => def.id))
    let id = base
    let suffix = 2
    while (taken.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    const next = [...current, { id, label: trimmed, tone }]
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
    set({ customEntityTypes: next })
    sync(next)
    get().pushHistory()
    return true
  },
})
