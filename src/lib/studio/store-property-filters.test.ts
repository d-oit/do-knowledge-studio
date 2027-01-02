import { beforeEach, describe, expect, it } from 'vitest'
import { STUDIO_STORAGE_KEY } from './hydration'
import { EMPTY_SAVED_SEARCH_FILTER } from './saved-searches'
import { CURRENT_SCHEMA_VERSION } from './migrations'
import { freshStore, validEnvelope, writeEnvelope } from './store-persist-test-helpers'
import type { CustomTypeDef } from './custom-types'

const PROJECT_TYPE: CustomTypeDef = {
  id: 'project-x',
  label: 'Project',
  tone: 'sky',
  fields: [
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'due', label: 'Due date', kind: 'date' },
  ],
}

const UNBLOCKED = { field: 'status', op: 'equals', value: 'unblocked' } as const

/** A fresh store with the Project type defined and no leftover filters. */
const storeWithProjectType = async () => {
  const fresh = await freshStore()
  await fresh.useStudioStore.persist.rehydrate()
  fresh.useStudioStore.setState({ customEntityTypes: [PROJECT_TYPE] })
  return fresh.useStudioStore
}

describe('library property predicates (Plan 299)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('adds, replaces, and clears predicates by field', async () => {
    const store = await storeWithProjectType()
    store.getState().addPropertyPredicate(UNBLOCKED)
    expect(store.getState().propertyPredicates).toEqual([UNBLOCKED])

    // One predicate per field: re-adding replaces rather than duplicating.
    store.getState().addPropertyPredicate({ field: 'status', op: 'empty' })
    expect(store.getState().propertyPredicates).toEqual([{ field: 'status', op: 'empty' }])

    store.getState().removePropertyPredicate('status')
    expect(store.getState().propertyPredicates).toEqual([])
  })

  it('drops predicates the newly selected type cannot answer, and names them', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    store.getState().addPropertyPredicate(UNBLOCKED)
    store.getState().addPropertyPredicate({
      field: 'due',
      op: 'between',
      value: '2026-03-01',
      valueTo: '2026-03-31',
    })
    expect(store.getState().propertyPredicates).toHaveLength(2)

    // Switching to a built-in type leaves no field to compare: the predicates
    // are removed and reported, instead of quietly filtering everything out.
    store.getState().setTypeFilter('note')
    expect(store.getState().propertyPredicates).toEqual([])
    expect(store.getState().droppedPropertyPredicateFields).toEqual(['status', 'due'])
  })

  it('keeps a predicate that survives the type change, and reports only the rest', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    store.getState().addPropertyPredicate(UNBLOCKED)

    store.getState().removeCustomTypeField('project-x', 'due')
    expect(store.getState().propertyPredicates).toEqual([UNBLOCKED])

    store.getState().removeCustomTypeField('project-x', 'status')
    expect(store.getState().propertyPredicates).toEqual([])
    expect(store.getState().droppedPropertyPredicateFields).toEqual(['status'])
  })

  it('clears the removal notice on the next predicate write', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    store.getState().addPropertyPredicate(UNBLOCKED)
    store.getState().setTypeFilter('note')
    expect(store.getState().droppedPropertyPredicateFields).toEqual(['status'])

    store.getState().clearPropertyPredicates()
    expect(store.getState().droppedPropertyPredicateFields).toEqual([])
  })

  it('clears the removal notice when a later type change drops nothing', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    store.getState().addPropertyPredicate(UNBLOCKED)
    store.getState().setTypeFilter('note')
    expect(store.getState().droppedPropertyPredicateFields).toEqual(['status'])

    // Switching back leaves nothing to reconcile, so the previous notice must
    // not stay on screen claiming fields were just dropped.
    store.getState().setTypeFilter('project-x')
    expect(store.getState().droppedPropertyPredicateFields).toEqual([])
    expect(store.getState().propertyPredicates).toEqual([])
  })

  it('clears the removal notice when a later field deletion drops nothing', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    store.getState().addPropertyPredicate(UNBLOCKED)
    store.getState().removeCustomTypeField('project-x', 'status')
    expect(store.getState().droppedPropertyPredicateFields).toEqual(['status'])

    // `due` carries no predicate, so deleting it removes nothing — and must not
    // keep the notice the previous deletion produced.
    store.getState().removeCustomTypeField('project-x', 'due')
    expect(store.getState().droppedPropertyPredicateFields).toEqual([])
  })

  it('persists the predicates across a reload', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    store.getState().addPropertyPredicate(UNBLOCKED)

    const raw = localStorage.getItem(STUDIO_STORAGE_KEY)
    expect(raw).toContain('"propertyPredicates":[{"field":"status","op":"equals","value":"unblocked"}]')

    const { useStudioStore } = await freshStore()
    await useStudioStore.persist.rehydrate()
    expect(useStudioStore.getState().propertyPredicates).toEqual([UNBLOCKED])
  })

  it('round-trips a saved view\'s property predicates through a reload', async () => {
    const store = await storeWithProjectType()
    store.getState().setTypeFilter('project-x')
    const added = store.getState().addSavedSearch({
      ...EMPTY_SAVED_SEARCH_FILTER,
      name: 'Unblocked this month',
      query: '',
      types: ['project-x'],
      propertyFilter: { version: 1, typeId: 'project-x', predicates: [UNBLOCKED] },
    })
    expect(added.ok).toBe(true)

    const { useStudioStore } = await freshStore()
    await useStudioStore.persist.rehydrate()
    const reloaded = useStudioStore.getState()
    expect(reloaded.customEntityTypes.map((def) => def.id)).toEqual(['project-x'])
    expect(reloaded.savedSearches[0]?.propertyFilter).toEqual({
      version: 1,
      typeId: 'project-x',
      predicates: [UNBLOCKED],
    })
  })

  it('loads an envelope written before property predicates existed', async () => {
    writeEnvelope(validEnvelope({ typeFilter: 'all' }), CURRENT_SCHEMA_VERSION)
    const { useStudioStore } = await freshStore()
    await useStudioStore.persist.rehydrate()
    expect(useStudioStore.getState().propertyPredicates).toEqual([])
  })

  it('keeps a corrupt stored predicate out of the store without refusing the corpus', async () => {
    writeEnvelope(
      {
        ...validEnvelope({ typeFilter: 'all' }),
        propertyPredicates: 'not-a-list',
      },
      CURRENT_SCHEMA_VERSION,
    )
    const { useStudioStore } = await freshStore()
    await useStudioStore.persist.rehydrate()
    const state = useStudioStore.getState()
    expect(state.propertyPredicates).toEqual([])
    // The corpus survived: a bad filter must never cost the user their library.
    expect(state.entities.length).toBeGreaterThan(0)
  })
})
