import { describe, expect, it } from 'vitest'
import { SYNC_SCOPE_SCHEMA_VERSION, type SyncScope } from 'dks-core'
import { makeClaim, makeEntity } from '@/lib/studio/test-helpers'
import { selectRecordsForShare } from './scope'

/**
 * The file-bundle share boundary (#1448).
 *
 * The room path has filtered entities and claims through the active scope since
 * Plan 290, but the file bundle passed the whole corpus into `buildSyncBundle`:
 * a user who deliberately narrowed their scope, then handed a `.dksb` file to a
 * collaborator, shared exactly what the room path was fixed to withhold. These
 * cases pin the selection that closes that boundary, including the dependency
 * closure (a selected entity's link targets travel with it) and the counts the
 * UI renders before export.
 */

const scopeOf = (mode: SyncScope['mode'], entityIds: string[] = []): SyncScope => ({
  schemaVersion: SYNC_SCOPE_SCHEMA_VERSION,
  mode,
  entityIds,
})

/** A → B link, plus an unrelated C. In selected mode, A drags B along. */
const corpus = () => {
  const linked = makeEntity({ id: 'a', name: 'Alpha', links: [{ targetId: 'b', relation: 'relates to' }] })
  const target = makeEntity({ id: 'b', name: 'Beta' })
  const unrelated = makeEntity({ id: 'c', name: 'Private' })
  return {
    entities: [linked, target, unrelated],
    claims: [
      makeClaim({ id: 'claim-a', entityId: 'a' }),
      makeClaim({ id: 'claim-b', entityId: 'b' }),
      makeClaim({ id: 'claim-c', entityId: 'c' }),
    ],
  }
}

describe('selectRecordsForShare', () => {
  it('shares everything in all mode (legacy whole-corpus mode)', () => {
    const { entities, claims } = corpus()
    const share = selectRecordsForShare(entities, claims, scopeOf('all'))

    expect(share.mode).toBe('all')
    expect(share.entities.map((entity) => entity.id)).toEqual(['a', 'b', 'c'])
    expect(share.claims.map((claim) => claim.id)).toEqual(['claim-a', 'claim-b', 'claim-c'])
    expect(share.excludedEntities).toBe(0)
    expect(share.excludedClaims).toBe(0)
  })

  it('withholds every record in local-only mode', () => {
    const { entities, claims } = corpus()
    const share = selectRecordsForShare(entities, claims, scopeOf('local-only'))

    expect(share.entities).toEqual([])
    expect(share.claims).toEqual([])
    expect(share.excludedEntities).toBe(3)
    expect(share.excludedClaims).toBe(3)
  })

  it('shares a selected entity with its link closure and nothing else', () => {
    const { entities, claims } = corpus()
    const share = selectRecordsForShare(entities, claims, scopeOf('selected', ['a']))

    // `b` travels with `a` because `a` links to it; `c` stays home.
    expect(share.entities.map((entity) => entity.id)).toEqual(['a', 'b'])
    expect(share.claims.map((claim) => claim.id)).toEqual(['claim-a', 'claim-b'])
    expect(share.excludedEntities).toBe(1)
    expect(share.excludedClaims).toBe(1)
  })

  it('fails closed when a selected id does not exist', () => {
    const { entities, claims } = corpus()
    const share = selectRecordsForShare(entities, claims, scopeOf('selected', ['missing']))

    expect(share.entities).toEqual([])
    expect(share.claims).toEqual([])
    expect(share.excludedEntities).toBe(3)
    expect(share.excludedClaims).toBe(3)
  })

  it('counts every claim whose parent stays home as excluded', () => {
    const { entities, claims } = corpus()
    const share = selectRecordsForShare(
      entities,
      // A claim on an entity the corpus does not contain must not leak in: its
      // parent is not in the closure, so it is excluded like any other.
      [...claims, makeClaim({ id: 'claim-orphan', entityId: 'gone' })],
      scopeOf('selected', ['a']),
    )

    expect(share.claims.map((claim) => claim.id)).toEqual(['claim-a', 'claim-b'])
    expect(share.excludedClaims).toBe(2)
  })

  it('reads the scope from the store when none is passed', async () => {
    const { entities, claims } = corpus()
    const { useStudioStore } = await import('@/lib/studio/store')
    useStudioStore.getState().setSyncScope(scopeOf('local-only'))
    try {
      expect(selectRecordsForShare(entities, claims).entities).toEqual([])
    } finally {
      useStudioStore.getState().setSyncScope(scopeOf('all'))
    }
  })
})
