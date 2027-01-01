import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useStudioStore } from '@/lib/studio/store'
import { makeClaim, makeEntity, resetStore } from '@/lib/studio/test-helpers'
import { commitMergedState, destroyBridge } from './bridge'
import { destroy } from './doc'

const OLDER_TIMESTAMP = '2026-01-01T00:00:00.000Z'
const NEWER_TIMESTAMP = '2026-01-02T00:00:00.000Z'

beforeEach(() => {
  destroyBridge()
  destroy()
  resetStore({ entities: [], claims: [] })
})

afterEach(() => {
  destroyBridge()
  destroy()
})

describe('commitMergedState', () => {
  it('preserves local records absent from a scoped incoming merge', () => {
    const localEntity = makeEntity({
      id: 'local-entity',
      name: 'Local only',
      createdAt: OLDER_TIMESTAMP,
      updatedAt: OLDER_TIMESTAMP,
    })
    const localClaim = makeClaim({
      id: 'local-claim',
      entityId: localEntity.id,
      statement: 'Local claim',
    })
    useStudioStore.setState({ entities: [localEntity], claims: [localClaim] })

    expect(commitMergedState([], [])).toBe(true)

    expect(useStudioStore.getState().entities).toEqual([localEntity])
    expect(useStudioStore.getState().claims).toEqual([localClaim])
  })

  it('merges same-ID records without dropping unrelated local entities', () => {
    const localShared = makeEntity({
      id: 'shared-entity',
      name: 'Local name',
      createdAt: OLDER_TIMESTAMP,
      updatedAt: OLDER_TIMESTAMP,
    })
    const localOnly = makeEntity({
      id: 'unrelated-entity',
      name: 'Unrelated local',
      createdAt: OLDER_TIMESTAMP,
      updatedAt: OLDER_TIMESTAMP,
    })
    const remoteShared = {
      ...localShared,
      name: 'Remote name',
      updatedAt: NEWER_TIMESTAMP,
    }
    useStudioStore.setState({ entities: [localShared, localOnly], claims: [] })

    expect(commitMergedState([remoteShared], [])).toBe(true)

    const entities = useStudioStore.getState().entities
    expect(entities).toHaveLength(2)
    expect(entities.find((entity) => entity.id === localShared.id)?.name).toBe('Remote name')
    expect(entities.find((entity) => entity.id === localOnly.id)).toEqual(localOnly)
  })
})
