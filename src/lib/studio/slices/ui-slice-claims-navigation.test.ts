import { beforeEach, describe, expect, it } from 'vitest'
import { useStudioStore } from '../store'
import { installStoreCoverageHooks } from '../store-coverage-support'

installStoreCoverageHooks()

/** Seed claim ids (src/lib/studio/seed-data.ts): c1 belongs to entity e1. */
const SEED_CLAIM_ID = 'c1'
const SEED_CLAIM_OWNER = 'e1'

beforeEach(() => {
  useStudioStore.getState().resetStore()
})

describe('openClaimsList', () => {
  it('opens the library on the claims list with fresh default filters', () => {
    useStudioStore.getState().openClaimsList()

    const state = useStudioStore.getState()
    expect(state.currentView).toBe('library')
    expect(state.libraryClaimsMode).toBe(true)
    expect(state.claimsListQuery).toBe('')
    expect(state.claimsListStatus).toBe('all')
    expect(state.claimsListEntityId).toBeNull()
    expect(state.claimsListScrollTop).toBe(0)
    expect(state.pendingClaimTarget).toBeNull()
  })

  it('seeds the verification filter from the target (#1343 Verified card)', () => {
    useStudioStore.getState().openClaimsList({ status: 'verified' })
    expect(useStudioStore.getState().claimsListStatus).toBe('verified')
  })

  it('scopes a claim handoff to its owner note and stores the focus target', () => {
    useStudioStore.getState().openClaimsList({ claimId: SEED_CLAIM_ID })

    const state = useStudioStore.getState()
    expect(state.pendingClaimTarget).toBe(SEED_CLAIM_ID)
    expect(state.claimsListEntityId).toBe(SEED_CLAIM_OWNER)
    expect(state.currentView).toBe('library')
  })

  it('re-seeds filters on every call so a stale session never survives', () => {
    useStudioStore.getState().openClaimsList()
    useStudioStore.getState().setClaimsListQuery('stale')
    useStudioStore.getState().setClaimsListStatus('disputed')

    useStudioStore.getState().openClaimsList({ status: 'verified' })

    const state = useStudioStore.getState()
    expect(state.claimsListQuery).toBe('')
    expect(state.claimsListStatus).toBe('verified')
    expect(state.claimsListEntityId).toBeNull()
  })
})

describe('claims-list session lifecycle', () => {
  it('generic library navigation ends the session with entity browsing', () => {
    useStudioStore.getState().openClaimsList()
    useStudioStore.getState().setView('library')

    const state = useStudioStore.getState()
    expect(state.currentView).toBe('library')
    expect(state.libraryClaimsMode).toBe(false)
  })

  it('exitClaimsList leaves the view on entity browsing', () => {
    useStudioStore.getState().openClaimsList()
    useStudioStore.getState().exitClaimsList()

    const state = useStudioStore.getState()
    expect(state.libraryClaimsMode).toBe(false)
    expect(state.currentView).toBe('library')
  })

  it('returnToClaimsList restores the session with filters and scroll intact (Back)', () => {
    useStudioStore.getState().openClaimsList()
    useStudioStore.getState().setClaimsListQuery('local-first')
    useStudioStore.getState().setClaimsListStatus('disputed')
    useStudioStore.getState().setClaimsListScrollTop(120)
    // Landing on a claim moves the user into the editor; the session fields
    // survive the round trip.
    useStudioStore.getState().openClaimInEditor(SEED_CLAIM_ID)
    expect(useStudioStore.getState().currentView).toBe('editor')

    useStudioStore.getState().returnToClaimsList()

    const state = useStudioStore.getState()
    expect(state.libraryClaimsMode).toBe(true)
    expect(state.currentView).toBe('library')
    expect(state.claimsListQuery).toBe('local-first')
    expect(state.claimsListStatus).toBe('disputed')
    expect(state.claimsListScrollTop).toBe(120)
  })
})

describe('openClaimInEditor', () => {
  it('opens the owning note and stores the one-shot focus target', () => {
    const outcome = useStudioStore.getState().openClaimInEditor(SEED_CLAIM_ID)

    expect(outcome).toBe('opened')
    const state = useStudioStore.getState()
    expect(state.pendingClaimTarget).toBe(SEED_CLAIM_ID)
    expect(state.editingEntityId).toBe(SEED_CLAIM_OWNER)
    expect(state.currentView).toBe('editor')
  })

  it('reports a missing claim without touching any navigation state', () => {
    const outcome = useStudioStore.getState().openClaimInEditor('no-such-claim')

    expect(outcome).toBe('missing')
    const state = useStudioStore.getState()
    expect(state.pendingClaimTarget).toBeNull()
    expect(state.editingEntityId).toBeNull()
    expect(state.currentView).toBe('home')
  })

  it('reports an orphan claim (deleted owner) without navigating', () => {
    const store = useStudioStore.getState()
    store.addClaim({
      entityId: 'deleted-entity',
      statement: 'Orphan claim',
      confidence: 0.5,
      verification: 'unverified',
    })
    // addClaim prepends, so the new orphan claim is first.
    const orphanId = useStudioStore.getState().claims[0]?.id ?? ''

    const outcome = useStudioStore.getState().openClaimInEditor(orphanId)

    expect(outcome).toBe('orphan')
    const state = useStudioStore.getState()
    expect(state.pendingClaimTarget).toBeNull()
    expect(state.editingEntityId).toBeNull()
    expect(state.currentView).toBe('home')
  })
})
