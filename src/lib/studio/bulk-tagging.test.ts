import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from './types'
import {
  BULK_TAG_ADD,
  BULK_TAG_REMOVE,
  indexEntitiesById,
  normalizeBulkTag,
  planBulkTagChange,
} from './bulk-tagging'
import { useStudioStore } from './store'

const makeEntity = (id: string, tags: string[]): Entity => ({
  id,
  name: `Entity ${id}`,
  type: 'note',
  description: `Description ${id}`,
  content: '',
  tags,
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-06-15T00:00:00Z',
  links: [],
})

describe('normalizeBulkTag', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeBulkTag('  research  ')).toBe('research')
  })

  it('strips one leading # like the entity editor (#1342)', () => {
    expect(normalizeBulkTag('  #research  ')).toBe('research')
  })

  it('strips only one leading # so a double hash is not stripped twice', () => {
    expect(normalizeBulkTag('##research')).toBe('#research')
  })
})

describe('planBulkTagChange', () => {
  it('adds the typed tag to records that lack it', () => {
    const entities = [makeEntity('a', ['alpha']), makeEntity('b', [])]
    const plan = planBulkTagChange(entities, ['a', 'b'], 'research', BULK_TAG_ADD)
    expect(plan.changed.map((e) => e.id)).toEqual(['a', 'b'])
    expect(plan.changed.every((e) => e.tags.includes('research'))).toBe(true)
    expect(plan.missingIds).toEqual([])
    expect(plan.unchangedIds).toEqual([])
  })

  it('skips records that already carry the tag in a different case (#1342)', () => {
    const entities = [makeEntity('a', ['Research'])]
    const plan = planBulkTagChange(entities, ['a'], 'research', BULK_TAG_ADD)
    expect(plan.changed).toEqual([])
    expect(plan.unchangedIds).toEqual(['a'])
  })

  it('removes every case variant of the tag', () => {
    const entities = [makeEntity('a', ['Research', 'research', 'alpha'])]
    const plan = planBulkTagChange(entities, ['a'], 'RESEARCH', BULK_TAG_REMOVE)
    expect(plan.changed).toHaveLength(1)
    expect(plan.changed[0]?.tags).toEqual(['alpha'])
  })

  it('skips removing from records without the tag and leaves updatedAt alone', () => {
    const entities = [makeEntity('a', ['alpha'])]
    const plan = planBulkTagChange(entities, ['a'], 'research', BULK_TAG_REMOVE)
    expect(plan.changed).toEqual([])
    expect(plan.unchangedIds).toEqual(['a'])
  })

  it('reports missing ids instead of resurrecting stale records', () => {
    const entities = [makeEntity('a', [])]
    const plan = planBulkTagChange(entities, ['a', 'gone'], 'research', BULK_TAG_ADD)
    expect(plan.changed.map((e) => e.id)).toEqual(['a'])
    expect(plan.missingIds).toEqual(['gone'])
  })

  it('dedupes repeated requested ids', () => {
    const entities = [makeEntity('a', [])]
    const plan = planBulkTagChange(entities, ['a', 'a'], 'research', BULK_TAG_ADD)
    expect(plan.changed).toHaveLength(1)
  })

  it('treats a #-prefixed add as the tag the record already has (#1342)', () => {
    const entities = [makeEntity('a', ['research'])]
    const plan = planBulkTagChange(entities, ['a'], '#research', BULK_TAG_ADD)
    expect(plan.changed).toEqual([])
    expect(plan.unchangedIds).toEqual(['a'])
  })

  it('builds an id → entity index', () => {
    const entities = [makeEntity('a', []), makeEntity('b', [])]
    const index = indexEntitiesById(entities)
    expect(index.get('a')).toBe(entities[0])
    expect(index.size).toBe(2)
  })

  it('uses a prebuilt index instead of scanning the corpus per id (#1342)', () => {
    const entities = [makeEntity('a', []), makeEntity('b', [])]
    const find = vi.spyOn(entities, 'find')
    const plan = planBulkTagChange(
      entities,
      ['a', 'b'],
      'research',
      BULK_TAG_ADD,
      indexEntitiesById(entities),
    )
    expect(plan.changed).toHaveLength(2)
    expect(find).not.toHaveBeenCalled()
  })

  it('plans nothing for a blank tag', () => {
    const entities = [makeEntity('a', [])]
    const plan = planBulkTagChange(entities, ['a'], '   ', BULK_TAG_ADD)
    expect(plan.changed).toEqual([])
    expect(plan.missingIds).toEqual([])
  })

  it('preserves unrelated fields of changed records', () => {
    const entity = { ...makeEntity('a', []), description: 'Keep me' }
    const plan = planBulkTagChange([entity], ['a'], 'research', BULK_TAG_ADD)
    expect(plan.changed[0]?.description).toBe('Keep me')
    expect(plan.changed[0]?.createdAt).toBe(entity.createdAt)
  })
})

describe('applyBulkTagChange (store action)', () => {
  beforeEach(() => {
    useStudioStore.getState().resetStore()
  })

  it('commits changed records in one batch and moves updatedAt only for them', () => {
    const store = useStudioStore.getState()
    const [a, b] = store.entities.slice(0, 2)
    if (!a || !b) return
    const untouched = store.entities.find((e) => e.id !== a.id && e.id !== b.id)
    if (!untouched) return
    const untouchedUpdatedAt = untouched.updatedAt
    const outcome = store.applyBulkTagChange({
      ids: [a.id],
      tag: 'bulk-test',
      operation: BULK_TAG_ADD,
    })
    const after = useStudioStore.getState()
    expect(outcome.changedCount).toBe(1)
    const first = after.entities.find((e) => e.id === a.id)
    const second = after.entities.find((e) => e.id === b.id)
    expect(first?.tags).toContain('bulk-test')
    expect(second?.tags).not.toContain('bulk-test')
    const stillUntouched = after.entities.find((e) => e.id === untouched.id)
    expect(stillUntouched?.updatedAt).toBe(untouchedUpdatedAt)
    // The whole batch is one undo step.
    after.undo()
    const undone = useStudioStore.getState()
    expect(undone.entities.find((e) => e.id === a.id)?.tags).not.toContain('bulk-test')
  })

  it('creates no history entry for a no-op batch (#1342)', () => {
    const store = useStudioStore.getState()
    const [a] = store.entities.slice(0, 1)
    if (!a) return
    store.applyBulkTagChange({ ids: [a.id], tag: a.tags[0] ?? 'seed', operation: BULK_TAG_ADD })
    const historyAfterNoop = useStudioStore.getState().entityHistory.length
    const outcome = store.applyBulkTagChange({
      ids: ['definitely-missing'],
      tag: 'anything',
      operation: BULK_TAG_ADD,
    })
    expect(outcome.changedCount).toBe(0)
    expect(outcome.missingCount).toBe(1)
    expect(useStudioStore.getState().entityHistory.length).toBe(historyAfterNoop)
    expect(useStudioStore.getState().bulkUndoAvailable).toBe(false)
  })

  it('offers Library undo only while the bulk step is the latest history entry', () => {
    const [first] = useStudioStore.getState().entities
    if (!first) return
    expect(useStudioStore.getState().bulkUndoAvailable).toBe(false)
    useStudioStore
      .getState()
      .applyBulkTagChange({ ids: [first.id], tag: 'library-undo', operation: BULK_TAG_ADD })
    expect(useStudioStore.getState().bulkUndoAvailable).toBe(true)
    // A later edit is a new history step; the Library undo must hide.
    const changed = useStudioStore.getState().entities.find((e) => e.id === first.id)
    if (!changed) return
    useStudioStore.getState().commitEntity({ ...changed, name: 'Edited after bulk' })
    expect(useStudioStore.getState().bulkUndoAvailable).toBe(false)
    // A fresh bulk step offers it again; undoing clears it.
    useStudioStore
      .getState()
      .applyBulkTagChange({ ids: [first.id], tag: 'library-undo-2', operation: BULK_TAG_ADD })
    expect(useStudioStore.getState().bulkUndoAvailable).toBe(true)
    useStudioStore.getState().undo()
    expect(useStudioStore.getState().bulkUndoAvailable).toBe(false)
  })

  it('re-reads the corpus at commit time so concurrent edits survive (#1342)', () => {
    const store = useStudioStore.getState()
    const [a] = store.entities.slice(0, 1)
    if (!a) return
    // An unrelated concurrent edit lands between planning and commit.
    const edited = { ...a, description: 'Concurrent edit' }
    useStudioStore.getState().commitEntity(edited)
    const outcome = useStudioStore
      .getState()
      .applyBulkTagChange({ ids: [a.id], tag: 'bulk-concurrent', operation: BULK_TAG_ADD })
    expect(outcome.changedCount).toBe(1)
    const after = useStudioStore.getState().entities.find((e) => e.id === a.id)
    expect(after?.description).toBe('Concurrent edit')
    expect(after?.tags).toContain('bulk-concurrent')
  })
})

describe('bulk selection lifecycle (#1342)', () => {
  beforeEach(() => {
    useStudioStore.getState().resetStore()
  })

  /** Puts the UI slice into selection mode with the given ids. */
  const select = (ids: string[]) => {
    useStudioStore.setState({ bulkSelectionActive: true, bulkSelectedIds: new Set(ids) })
  }

  it('clears the selection and exits the mode when the store resets', () => {
    const [first] = useStudioStore.getState().entities
    if (!first) return
    select([first.id])
    useStudioStore.getState().resetStore()
    const state = useStudioStore.getState()
    expect(state.bulkSelectionActive).toBe(false)
    expect(state.bulkSelectedIds.size).toBe(0)
  })

  it('clears the selection and exits the mode when an import replaces the corpus', () => {
    const [first] = useStudioStore.getState().entities
    if (!first) return
    select([first.id])
    useStudioStore.getState().importData([makeEntity('imported', [])], [])
    const state = useStudioStore.getState()
    expect(state.bulkSelectionActive).toBe(false)
    expect(state.bulkSelectedIds.size).toBe(0)
  })

  it('removes a deleted record from the selection but keeps the other ids', () => {
    const [first, second] = useStudioStore.getState().entities
    if (!first || !second) return
    select([first.id, second.id])
    useStudioStore.getState().deleteEntity(first.id)
    expect([...useStudioStore.getState().bulkSelectedIds]).toEqual([second.id])
    expect(useStudioStore.getState().bulkSelectionActive).toBe(true)
  })

  it('removes the merged-away record from the selection but keeps the other ids', () => {
    const [survivor, loser, other] = useStudioStore.getState().entities
    if (!survivor || !loser || !other) return
    select([loser.id, other.id])
    expect(useStudioStore.getState().mergeEntities(survivor.id, loser.id)).toBe(true)
    expect([...useStudioStore.getState().bulkSelectedIds]).toEqual([other.id])
  })
})
