// skipcq: JS-0105 -- mock BroadcastChannel class methods intentionally delegate to vi.fn spies without using this
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useStudioStore } from './store'
import {
  initCrossTabSync,
  stopCrossTabSync,
  applyRemoteEnvelope,
  TAB_ORIGIN_ID,
  STUDIO_CROSS_TAB_CHANNEL,
  getIsApplyingRemoteUpdate,
} from './cross-tab'
import { resetDeletions } from './cross-tab-tombstones'
import { STUDIO_STORAGE_KEY } from './hydration'
import { AT_REST_MIGRATION_KEY } from './at-rest-session'
import type { Entity, Claim } from './types'
import { buildSavedGraphView } from './graph-views'
import { MAX_SAVED_SEARCHES, SavedSearchesSchema } from './saved-searches'
import { getEntityTypeDefs, syncCustomEntityTypes } from './entity-types'
import { toEntityTypeDef } from './custom-types'

const ENTITY_A: Entity = {
  id: 'ent-a',
  name: 'Entity A from Tab A',
  type: 'note',
  description: 'Description A',
  content: 'Content A',
  tags: ['tab-a'],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  links: [],
}

const ENTITY_B: Entity = {
  id: 'ent-b',
  name: 'Entity B from Tab B',
  type: 'concept',
  description: 'Description B',
  content: 'Content B',
  tags: ['tab-b'],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T11:00:00.000Z',
  updatedAt: '2026-01-01T11:00:00.000Z',
  links: [],
}

const CLAIM_A: Claim = {
  id: 'claim-a',
  entityId: 'ent-a',
  statement: 'Statement A from Tab A',
  confidence: 0.9,
  verification: 'verified',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  version: 1,
}

const CLAIM_B: Claim = {
  id: 'claim-b',
  entityId: 'ent-b',
  statement: 'Statement B from Tab B',
  confidence: 0.8,
  verification: 'unverified',
  createdAt: '2026-01-01T11:00:00.000Z',
  updatedAt: '2026-01-01T11:00:00.000Z',
  version: 1,
}
// Deletion-broadcast and re-creation timestamps are fixed rather than wall-clock
// so these tests stay deterministic regardless of when they run.
const DELETE_BROADCAST_TIME = Date.parse('2026-01-02T00:00:00.000Z')
const RECREATED_AFTER_DELETE_TIME = '2026-01-03T00:00:00.000Z'

describe('cross-tab store coordination', () => {
  beforeEach(() => {
    stopCrossTabSync()
    resetDeletions()
    useStudioStore.setState({
      entities: [],
      claims: [],
      entityHistory: [{ entities: [], claims: [] }],
      historyIndex: 0,
      graph: undefined,
      mindMap: undefined,
      links: undefined,
      tags: undefined,
      // Shared list slices persist across tests in this file's store; reset
      // them so a propagation test cannot make a later one look changed.
      savedSearches: [],
      graphViews: [],
      customEntityTypes: [],
      proposals: [],
      chat: [],
    })
  })

  it('does not broadcast the hydrated corpus when init runs before hydration finishes', () => {
    // Regression (Plan 158 P2-10). initCrossTabSync is reached through a
    // dynamic import, so it can attach AFTER persist swapped the stored
    // corpus in. Broadcasting then diffs hydrated state against the seed it
    // replaced and pushes the whole recovered library to every other tab.
    const posted: unknown[] = []
    vi.stubGlobal('BroadcastChannel', class {
      postMessage = (m: unknown) => { posted.push(m) }
      close = () => undefined
      addEventListener = () => undefined
    })

    // Simulate "not yet hydrated": the listener is deferred, so the hydration
    // set() below must not produce a broadcast.
    const persist = useStudioStore.persist
    // Held on an object, not a bare `let`: TypeScript's flow analysis does not
    // track assignments made inside a callback, so a nullable `let` would be
    // narrowed to `null` at the call site and read as non-callable.
    const capturedFinish: { current: (() => void) | null } = { current: null }
    vi.spyOn(persist, 'hasHydrated').mockReturnValue(false)
    // PersistListener receives the finished state; wrap it so the captured
    // handle stays zero-arg for the `capturedFinish.current?.()` call below.
    vi.spyOn(persist, 'onFinishHydration').mockImplementation((cb) => {
      capturedFinish.current = () => { cb(useStudioStore.getState()) }
      return () => { capturedFinish.current = null }
    })

    initCrossTabSync()

    // The store swaps in a "recovered" corpus while the subscription waits.
    useStudioStore.setState({
      entities: [{ ...ENTITY_A, name: 'Recovered' }],
      claims: [],
    })
    expect(posted).toEqual([])

    // Once hydration finishes the subscription attaches and normal
    // user-driven edits broadcast again.
    capturedFinish.current?.()
    useStudioStore.setState({ claims: [{ ...CLAIM_A, statement: 'after' }] })
    expect(posted.length).toBeGreaterThan(0)

    vi.spyOn(persist, 'hasHydrated').mockRestore()
    vi.spyOn(persist, 'onFinishHydration').mockRestore()
  })

  afterEach(() => {
    stopCrossTabSync()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('performs field-level entity merge without overwriting local tab entities', () => {
    // Tab B local state has ENTITY_B
    useStudioStore.setState({ entities: [ENTITY_B] })

    // Tab A remote state has ENTITY_A
    const remoteSlice = {
      entities: [ENTITY_A],
      claims: [],
    }

    const applied = applyRemoteEnvelope(remoteSlice, 'tab-a-origin')
    expect(applied).toBe(true)

    const current = useStudioStore.getState().entities
    expect(current).toHaveLength(2)
    expect(current.some((e) => e.id === 'ent-a')).toBe(true)
    expect(current.some((e) => e.id === 'ent-b')).toBe(true)
  })

  it('clears the Library bulk undo when a remote change rebases history', () => {
    useStudioStore.setState({ bulkUndoAvailable: true })
    const applied = applyRemoteEnvelope({ entities: [ENTITY_A], claims: [] }, 'tab-a-origin')
    expect(applied).toBe(true)
    const state = useStudioStore.getState()
    // The rebase replaces the local history the shortcut pointed into.
    expect(state.historyIndex).toBe(0)
    expect(state.bulkUndoAvailable).toBe(false)
  })

  it('performs field-level claim merge without overwriting local tab claims', () => {
    // Tab B local state has CLAIM_B
    useStudioStore.setState({ claims: [CLAIM_B] })

    // Tab A remote state has CLAIM_A
    const remoteSlice = {
      entities: [],
      claims: [CLAIM_A],
    }

    const applied = applyRemoteEnvelope(remoteSlice, 'tab-a-origin')
    expect(applied).toBe(true)

    const currentClaims = useStudioStore.getState().claims
    expect(currentClaims).toHaveLength(2)
    expect(currentClaims.some((c) => c.id === 'claim-a')).toBe(true)
    expect(currentClaims.some((c) => c.id === 'claim-b')).toBe(true)
  })

  it('guards against feedback loops by ignoring envelopes from the same tab origin', () => {
    useStudioStore.setState({ entities: [ENTITY_B] })

    const remoteSlice = {
      entities: [ENTITY_A],
      claims: [],
    }

    // Call with matching TAB_ORIGIN_ID
    const applied = applyRemoteEnvelope(remoteSlice, TAB_ORIGIN_ID)
    expect(applied).toBe(false)

    // Store state remains untouched
    const current = useStudioStore.getState().entities
    expect(current).toHaveLength(1)
    expect(current[0].id).toBe('ent-b')
  })

  it('safely rejects corrupt or invalid persistence envelopes', () => {
    useStudioStore.setState({ entities: [ENTITY_B] })

    const invalidPayloads = [
      null,
      undefined,
      'not-an-object',
      { entities: 'not-an-array' },
      { entities: [{ id: 'bad', type: 'invalid-enum-type' }] },
    ]

    invalidPayloads.forEach((payload) => {
      const applied = applyRemoteEnvelope(payload, 'tab-a-origin')
      expect(applied).toBe(false)
    })

    expect(useStudioStore.getState().entities).toHaveLength(1)
    expect(useStudioStore.getState().entities[0].id).toBe('ent-b')
  })

  it('ignores redundant updates when remote data matches local state', () => {
    useStudioStore.setState({ entities: [ENTITY_A], claims: [CLAIM_A] })

    const matchingPayload = {
      entities: [ENTITY_A],
      claims: [CLAIM_A],
    }

    const applied = applyRemoteEnvelope(matchingPayload, 'tab-a-origin')
    expect(applied).toBe(false)
  })

  it('applies remote canvas fields even when entities and claims are unchanged', () => {
    const remoteGraph = {
      nodes: [{ id: 'ent-b', label: 'Node B', type: 'concept' as const, x: 0, y: 0 }],
      edges: [],
    }
    const remoteTags = [{ id: 'tag-1', name: 'Important', color: '#ff0000' }]

    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], graph: undefined, tags: undefined })

    const applied = applyRemoteEnvelope(
      {
        entities: [ENTITY_B],
        claims: [CLAIM_B],
        graph: remoteGraph,
        tags: remoteTags,
      },
      'tab-a-origin',
    )

    expect(applied).toBe(true)
    expect(useStudioStore.getState().graph).toEqual(remoteGraph)
    expect(useStudioStore.getState().tags).toEqual(remoteTags)
  })


  it('broadcasts a list-only change (saved search) that leaves the corpus untouched', () => {
    const posted: unknown[] = []
    vi.stubGlobal('BroadcastChannel', class {
      postMessage = (m: unknown) => { posted.push(m) }
      close = () => undefined
    })
    initCrossTabSync()

    const savedSearch = {
      id: 'search-1',
      name: 'Unverified research',
      query: 'research',
      mode: 'hybrid' as const,
      types: [],
      tags: [],
      claimStatus: ['unverified' as const],
      minConfidence: 0,
      updatedWithinDays: 7,
      hasConflictsOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    useStudioStore.setState({ savedSearches: [savedSearch] })

    expect(posted).toHaveLength(1)
    // The whole persisted slice is the wire payload; the new saved search is
    // what makes a corpus-unchanged change worth broadcasting at all.
    expect(posted[0]).toMatchObject({ payload: { savedSearches: [savedSearch] } })
  })

  it('omits tab-local fields from the broadcast payload (plan 264 #8)', () => {
    const posted: unknown[] = []
    vi.stubGlobal('BroadcastChannel', class {
      postMessage = (m: unknown) => { posted.push(m) }
      close = () => undefined
    })
    initCrossTabSync()

    useStudioStore.setState({
      entities: [ENTITY_A],
      claims: [CLAIM_A],
      chat: [{ id: 'c1', role: 'user', content: 'tab-local conversation', timestamp: new Date().toISOString() }],
      proposals: [{ id: 'p1' } as never],
      currentView: 'graph',
      typeFilter: 'concept',
      sortBy: 'name',
      sortDir: 'asc',
      tagQuery: 'important',
      hasDescriptionOnly: true,
      viewMode: 'list',
      showAll: true,
      rightPanelOpen: false,
    })

    expect(posted.length).toBeGreaterThan(0)
    const payload = (posted[0] as { payload: Record<string, unknown> }).payload
    // Synced fields are present.
    expect(payload).toHaveProperty('entities')
    expect(payload).toHaveProperty('claims')
    expect(payload).toHaveProperty('graph')
    expect(payload).toHaveProperty('mindMap')
    expect(payload).toHaveProperty('links')
    expect(payload).toHaveProperty('tags')
    expect(payload).toHaveProperty('savedSearches')
    expect(payload).toHaveProperty('graphViews')
    expect(payload).toHaveProperty('customEntityTypes')
    // Tab-local fields are absent: broadcasting them would pay serialization
    // cost for data the receiving tab deliberately never applies.
    expect(payload).not.toHaveProperty('chat')
    expect(payload).not.toHaveProperty('proposals')
    expect(payload).not.toHaveProperty('currentView')
    expect(payload).not.toHaveProperty('typeFilter')
    expect(payload).not.toHaveProperty('sortBy')
    expect(payload).not.toHaveProperty('sortDir')
    expect(payload).not.toHaveProperty('tagQuery')
    expect(payload).not.toHaveProperty('hasDescriptionOnly')
    expect(payload).not.toHaveProperty('viewMode')
    expect(payload).not.toHaveProperty('showAll')
    expect(payload).not.toHaveProperty('rightPanelOpen')
  })

  it('broadcasts which shared list items were deleted', () => {
    const posted: unknown[] = []
    vi.stubGlobal('BroadcastChannel', class {
      postMessage = (m: unknown) => { posted.push(m) }
      close = () => undefined
    })
    initCrossTabSync()

    const kept = {
      id: 'search-kept',
      name: 'Kept',
      query: 'alpha',
      mode: 'lexical' as const,
      types: [],
      tags: [],
      claimStatus: [],
      minConfidence: 0,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    useStudioStore.setState({ savedSearches: [kept, { ...kept, id: 'search-doomed' }] })
    useStudioStore.setState({ savedSearches: [kept] })

    // Without the id list a receiving tab can only union, never remove.
    expect(posted.at(-1)).toMatchObject({ deletedSavedSearches: ['search-doomed'] })
  })

  it('applies list slices piggybacked on a corpus update', () => {
    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: [] })
    const remoteSearch = {
      id: 'search-1',
      name: 'From tab A',
      query: 'alpha',
      mode: 'lexical' as const,
      types: [],
      tags: [],
      claimStatus: [],
      minConfidence: 0.5,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }

    const remoteView = buildSavedGraphView(
      {
        name: 'View',
        filter: {
          types: [],
          tags: [],
          relations: [],
          verifiedOnly: false,
          minConfidence: 0,
          updatedAfter: null,
          updatedBefore: null,
        },
        layout: 'force',
        focusMode: false,
        viewport: { panX: 0, panY: 0, zoom: 1 },
        query: null,
      },
      { id: 'view-1', createdAt: '2026-01-01T00:00:00.000Z' },
    )

    const applied = applyRemoteEnvelope(
      {
        entities: [ENTITY_A],
        claims: [],
        savedSearches: [remoteSearch],
        graphViews: [remoteView],
      },
      'tab-a-origin',
    )

    expect(applied).toBe(true)
    expect(useStudioStore.getState().savedSearches).toEqual([remoteSearch])
    expect(useStudioStore.getState().graphViews).toHaveLength(1)
  })

  it('unions shared lists instead of replacing them, so a concurrent edit survives (plan 264 review)', () => {
    const sharedSearch = {
      id: 'search-shared',
      name: 'Shared',
      query: 'alpha',
      mode: 'lexical' as const,
      types: [],
      tags: [],
      claimStatus: [],
      minConfidence: 0,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    const localOnly = { ...sharedSearch, id: 'search-local', name: 'Made in tab B' }
    const remoteOnly = { ...sharedSearch, id: 'search-remote', name: 'Made in tab A' }
    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: [sharedSearch, localOnly] })

    const applied = applyRemoteEnvelope(
      { entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: [sharedSearch, remoteOnly] },
      'tab-a-origin',
    )

    expect(applied).toBe(true)
    // Whole-array replacement would drop "Made in tab B"; a union keeps both.
    expect(useStudioStore.getState().savedSearches.map((search) => search.id).sort()).toEqual([
      'search-local',
      'search-remote',
      'search-shared',
    ])
  })

  it('drops a shared list item deleted by a peer, even from a stale snapshot that still holds it', () => {
    const search = {
      id: 'search-gone',
      name: 'Deleted in A',
      query: 'alpha',
      mode: 'lexical' as const,
      types: [],
      tags: [],
      claimStatus: [],
      minConfidence: 0,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: [search] })

    const capturedChannels: FakeBroadcastChannel[] = []
    class FakeBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
    initCrossTabSync()

    // Tab A deleted the search, but a third tab's stale snapshot still
    // contains it and arrives after the deletion broadcast.
    capturedChannels[0]?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: { entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: [search] },
        deletedSavedSearches: [search.id],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)

    // Without the tombstone a union merge resurrects the deleted search.
    expect(useStudioStore.getState().savedSearches).toEqual([])
    vi.unstubAllGlobals()
  })

  it('keeps a local custom type in the runtime registry when applying a peer list (plan 264 review)', () => {
    const localType = { id: 'local-only', label: 'Local Only', tone: 'sky' as const, fields: [] }
    const remoteType = { id: 'remote-only', label: 'Remote Only', tone: 'clay' as const, fields: [] }
    useStudioStore.setState({
      entities: [ENTITY_B],
      claims: [CLAIM_B],
      customEntityTypes: [localType],
    })
    syncCustomEntityTypes(useStudioStore.getState().customEntityTypes.map(toEntityTypeDef))

    const applied = applyRemoteEnvelope(
      { entities: [ENTITY_B], claims: [CLAIM_B], customEntityTypes: [remoteType] },
      'tab-a-origin',
    )

    expect(applied).toBe(true)
    expect(useStudioStore.getState().customEntityTypes.map((def) => def.id).sort()).toEqual([
      'local-only',
      'remote-only',
    ])
    // The runtime registry must contain the union, not only the peer's list:
    // otherwise the locally created type loses its badge.
    expect(getEntityTypeDefs().some((def) => def.id === 'local-only')).toBe(true)
    expect(getEntityTypeDefs().some((def) => def.id === 'remote-only')).toBe(true)
  })

  it('caps a union-merged list at the schema maximum instead of invalidating the envelope', () => {
    const makeSearch = (index: number, prefix: string) => ({
      id: `${prefix}-${index}`,
      name: `${prefix} ${index}`,
      query: 'alpha',
      mode: 'lexical' as const,
      types: [],
      tags: [],
      claimStatus: [],
      minConfidence: 0,
      updatedWithinDays: 0,
      hasConflictsOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    const local = Array.from({ length: MAX_SAVED_SEARCHES }, (_, i) => makeSearch(i, 'local'))
    const remote = Array.from({ length: MAX_SAVED_SEARCHES }, (_, i) => makeSearch(i, 'remote'))
    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: local })

    const applied = applyRemoteEnvelope(
      { entities: [ENTITY_B], claims: [CLAIM_B], savedSearches: remote },
      'tab-a-origin',
    )

    expect(applied).toBe(true)
    expect(useStudioStore.getState().savedSearches.length).toBeLessThanOrEqual(MAX_SAVED_SEARCHES)
    // The merged list must still pass the persisted schema the next hydrate uses.
    expect(SavedSearchesSchema.safeParse(useStudioStore.getState().savedSearches).success).toBe(true)
  })

  it('keeps a re-created custom type that reuses a deleted id', () => {
    const type = {
      id: 'reused',
      label: 'Reused',
      tone: 'sky' as const,
      fields: [],
      createdAt: RECREATED_AFTER_DELETE_TIME,
    }
    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], customEntityTypes: [type] })
    const capturedChannels: FakeBroadcastChannel[] = []
    class FakeBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
    initCrossTabSync()

    // A peer deleted "reused" earlier; a snapshot carrying a newly re-created
    // definition arrives afterwards and must survive the tombstone.
    capturedChannels[0]?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: { entities: [ENTITY_B], claims: [CLAIM_B], customEntityTypes: [type] },
        deletedCustomEntityTypes: ['reused'],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)

    expect(useStudioStore.getState().customEntityTypes.map((def) => def.id)).toEqual(['reused'])
    vi.unstubAllGlobals()
  })

  it('keeps tab-local view state when lists arrive with a corpus update', () => {
    useStudioStore.setState({ entities: [ENTITY_B], claims: [CLAIM_B], proposals: [], chat: [] })

    applyRemoteEnvelope(
      {
        entities: [ENTITY_A],
        claims: [],
        // A peer with an empty inbox must not wipe a locally pending review,
        // and chat history is per-tab conversation, not shared corpus.
        proposals: [],
        chat: [{ id: 'c1', role: 'user', content: 'from another tab' }],
      },
      'tab-a-origin',
    )

    expect(useStudioStore.getState().proposals).toEqual([])
    expect(useStudioStore.getState().chat).toEqual([])
  })


  it('ignores redundant envelopes whose canvas fields also match local state', () => {
    const remoteGraph = {
      nodes: [{ id: 'ent-b', label: 'Node B', type: 'concept' as const, x: 0, y: 0 }],
      edges: [],
    }

    useStudioStore.setState({ entities: [ENTITY_A], claims: [CLAIM_A], graph: remoteGraph })

    const matchingPayload = {
      entities: [ENTITY_A],
      claims: [CLAIM_A],
      graph: remoteGraph,
    }

    const applied = applyRemoteEnvelope(matchingPayload, 'tab-a-origin')
    expect(applied).toBe(false)
  })

  it('applies remote canvas clears when another tab resets its canvas fields', () => {
    const remoteGraph = {
      nodes: [{ id: 'ent-b', label: 'Node B', type: 'concept' as const, x: 0, y: 0 }],
      edges: [],
    }
    const remoteTags = [{ id: 'tag-1', name: 'Important', color: '#ff0000' }]

    useStudioStore.setState({ entities: [ENTITY_A], claims: [CLAIM_A], graph: remoteGraph, tags: remoteTags })

    const applied = applyRemoteEnvelope(
      {
        entities: [ENTITY_A],
        claims: [CLAIM_A],
        graph: null,
        tags: null,
      },
      'tab-a-origin',
    )

    expect(applied).toBe(true)
    expect(useStudioStore.getState().graph).toBeUndefined()
    expect(useStudioStore.getState().tags).toBeUndefined()
  })

  it('ignores redundant envelopes that clear already-cleared canvas fields', () => {
    useStudioStore.setState({ entities: [ENTITY_A], claims: [CLAIM_A], graph: undefined })

    const applied = applyRemoteEnvelope(
      {
        entities: [ENTITY_A],
        claims: [CLAIM_A],
        graph: null,
      },
      'tab-a-origin',
    )

    expect(applied).toBe(false)
  })

  it('manages isApplyingRemoteUpdate flag state during remote application', () => {
    expect(getIsApplyingRemoteUpdate()).toBe(false)

    const remoteSlice = {
      entities: [ENTITY_A],
      claims: [],
    }

    applyRemoteEnvelope(remoteSlice, 'tab-a-origin')
    expect(getIsApplyingRemoteUpdate()).toBe(false)
  })

  it('raises isApplyingRemoteUpdate while a remote update is applied', () => {
    // Sample the flag from inside the store subscription: without the guard the
    // observed value is false and this test fails, so a guard regression cannot
    // slip through a before/after sampling.
    const observed: boolean[] = []
    const unsubscribe = useStudioStore.subscribe((state, previous) => {
      if (state.entities !== previous.entities) {
        observed.push(getIsApplyingRemoteUpdate())
      }
    })

    applyRemoteEnvelope({ entities: [ENTITY_A], claims: [] }, 'tab-a-origin')
    unsubscribe()

    expect(observed).toEqual([true])
    expect(getIsApplyingRemoteUpdate()).toBe(false)
  })

  it('subscribes and cleans up BroadcastChannel and window storage listener on init/stop', () => {
    expect(STUDIO_CROSS_TAB_CHANNEL).toBe('do-knowledge-studio-crosstab')
    const postMessageMock = vi.fn()
    const closeMock = vi.fn()

    class MockBroadcastChannel {
      name: string
      onmessage: ((ev: MessageEvent) => void) | null = null
      constructor(name: string) {
        this.name = name
      }
      // Arrow properties so the class-methods-use-this lint does not flag the
      // mock methods: they intentionally delegate to the outer vi.fn spies.
      postMessage = (msg: unknown): void => {
        postMessageMock(msg)
      }
      close = (): void => {
        closeMock()
        this.onmessage = null
      }
    }

    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)

    const addEventListenerSpy = vi.spyOn(window, 'addEventListener')
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')

    const cleanup = initCrossTabSync()
    expect(addEventListenerSpy).toHaveBeenCalledWith('storage', expect.any(Function))

    cleanup()
    expect(removeEventListenerSpy).toHaveBeenCalledWith('storage', expect.any(Function))
    expect(closeMock).toHaveBeenCalled()

    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('handles window storage events from other tabs correctly', () => {
    useStudioStore.setState({ entities: [ENTITY_B] })

    let storageHandler: ((e: StorageEvent) => void) | null = null
    const addEventListenerSpy = vi.spyOn(window, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'storage') {
        storageHandler = handler as (e: StorageEvent) => void
      }
    })

    initCrossTabSync()
    expect(storageHandler).not.toBeNull()

    // Simulate storage event from another tab
    const event = new StorageEvent('storage', {
      key: STUDIO_STORAGE_KEY,
      newValue: JSON.stringify({
        state: {
          entities: [ENTITY_A],
          claims: [],
        },
        version: 5,
      }),
    })

    storageHandler!(event)

    const current = useStudioStore.getState().entities
    expect(current).toHaveLength(2)

    addEventListenerSpy.mockRestore()
  })

  it('does not apply tab-local fields from a stale whole-state storage snapshot', () => {
    const localChat = [{ id: 'local-chat', role: 'assistant' as const, content: 'Keep this tab', timestamp: '2026-01-01T00:00:00.000Z' }]
    const localProposal = {
      kind: 'claim' as const,
      id: 'local-proposal',
      noteId: 'ent-b',
      noteName: 'Entity B from Tab B',
      statement: 'Keep this review',
      entityName: null,
      evidence: '',
      confidence: 0.5,
      model: 'test-model',
      provider: 'local',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'pending' as const,
      duplicateOf: null,
    }
    useStudioStore.setState({
      entities: [ENTITY_B],
      claims: [],
      chat: localChat,
      proposals: [localProposal],
      currentView: 'graph',
      typeFilter: 'concept',
      sortBy: 'name',
      sortDir: 'asc',
      tagQuery: 'local',
      hasDescriptionOnly: true,
      viewMode: 'list',
      showAll: true,
      rightPanelOpen: false,
    })

    let storageHandler: ((e: StorageEvent) => void) | null = null
    const addEventListenerSpy = vi.spyOn(window, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'storage') storageHandler = handler as (e: StorageEvent) => void
    })
    initCrossTabSync()

    storageHandler!(new StorageEvent('storage', {
      key: STUDIO_STORAGE_KEY,
      newValue: JSON.stringify({
        state: {
          entities: [ENTITY_A],
          claims: [],
          chat: [{ id: 'remote-chat', role: 'user', content: 'Do not apply', timestamp: '2026-01-02T00:00:00.000Z' }],
          proposals: [],
          currentView: 'home',
          typeFilter: 'all',
          sortBy: 'updated',
          sortDir: 'desc',
          tagQuery: 'remote',
          hasDescriptionOnly: false,
          viewMode: 'grid',
          showAll: false,
          rightPanelOpen: true,
        },
        version: 5,
      }),
    }))

    const state = useStudioStore.getState()
    expect(state.entities.map((entity) => entity.id).sort()).toEqual(['ent-a', 'ent-b'])
    expect(state.chat).toEqual(localChat)
    expect(state.proposals).toEqual([localProposal])
    expect(state.currentView).toBe('graph')
    expect(state.typeFilter).toBe('concept')
    expect(state.sortBy).toBe('name')
    expect(state.sortDir).toBe('asc')
    expect(state.tagQuery).toBe('local')
    expect(state.hasDescriptionOnly).toBe(true)
    expect(state.viewMode).toBe('list')
    expect(state.showAll).toBe(true)
    expect(state.rightPanelOpen).toBe(false)
    addEventListenerSpy.mockRestore()
  })

  it('propagates deletions broadcast by another tab', () => {
    useStudioStore.setState({ entities: [ENTITY_A, ENTITY_B], claims: [CLAIM_A, CLAIM_B] })

    const capturedChannels: FakeBroadcastChannel[] = []
    class FakeBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)

    initCrossTabSync()
    const fakeChannel = capturedChannels[0]
    expect(fakeChannel?.onmessage).not.toBeNull()

    fakeChannel?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: {
          entities: [ENTITY_B],
          claims: [CLAIM_B],
        },
        deletedEntityIds: ['ent-a'],
        deletedClaimIds: ['claim-a'],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)

    const state = useStudioStore.getState()
    expect(state.entities.map((entity) => entity.id)).toEqual(['ent-b'])
    expect(state.claims.map((claim) => claim.id)).toEqual(['claim-b'])

    vi.unstubAllGlobals()
  })

  it('drops claims whose entity was removed by the same remote deletion', () => {
    useStudioStore.setState({ entities: [ENTITY_A, ENTITY_B], claims: [CLAIM_A, CLAIM_B] })

    const capturedChannels: FakeBroadcastChannel2[] = []
    class FakeBroadcastChannel2 {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel2)

    initCrossTabSync()
    const fakeChannel = capturedChannels[0]
    expect(fakeChannel?.onmessage).not.toBeNull()

    // Remote deletes ent-a without listing claim-a in deletedClaimIds: the
    // receiving tab must still cascade-drop the now-dangling claim.
    fakeChannel?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: {
          entities: [ENTITY_B],
          claims: [CLAIM_B],
        },
        deletedEntityIds: ['ent-a'],
        deletedClaimIds: [],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)

    const state = useStudioStore.getState()
    expect(state.entities.map((entity) => entity.id)).toEqual(['ent-b'])
    expect(state.claims.map((claim) => claim.id)).toEqual(['claim-b'])

    vi.unstubAllGlobals()
  })

  it('keeps local items updated after the remote deletion was sent', () => {
    const recreatedEntity = { ...ENTITY_A, updatedAt: RECREATED_AFTER_DELETE_TIME }
    const recreatedClaim = { ...CLAIM_A, updatedAt: RECREATED_AFTER_DELETE_TIME }
    useStudioStore.setState({ entities: [recreatedEntity], claims: [recreatedClaim] })

    const capturedChannels: FakeBroadcastChannel[] = []
    class FakeBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)

    initCrossTabSync()
    const fakeChannel = capturedChannels[0]
    expect(fakeChannel?.onmessage).not.toBeNull()

    // Remote tab deleted the items before the local re-creation landed.
    fakeChannel?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: {
          entities: [],
          claims: [],
        },
        deletedEntityIds: ['ent-a'],
        deletedClaimIds: ['claim-a'],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)

    const state = useStudioStore.getState()
    expect(state.entities.map((entity) => entity.id)).toEqual(['ent-a'])
    expect(state.claims.map((claim) => claim.id)).toEqual(['claim-a'])

    vi.unstubAllGlobals()
  })

  it('does not resurrect tombstoned items via the storage fallback path', () => {
    useStudioStore.setState({ entities: [ENTITY_A, ENTITY_B], claims: [CLAIM_A, CLAIM_B] })

    // Seed the session tombstone registry with a broadcast deletion.
    const capturedChannels: FakeBroadcastChannel5[] = []
    class FakeBroadcastChannel5 {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel5)
    initCrossTabSync()
    const fakeChannel = capturedChannels[0]
    expect(fakeChannel?.onmessage).not.toBeNull()

    fakeChannel?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: { entities: [ENTITY_B], claims: [CLAIM_B] },
        deletedEntityIds: ['ent-a'],
        deletedClaimIds: ['claim-a'],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)
    expect(useStudioStore.getState().entities.map((entity) => entity.id)).toEqual(['ent-b'])

    // A stale storage snapshot carries no delete lists; the tombstone registry
    // must keep the deleted item out of the merge union.
    const applied = applyRemoteEnvelope({ entities: [ENTITY_A, ENTITY_B], claims: [CLAIM_A, CLAIM_B] })
    expect(applied).toBe(false)
    expect(useStudioStore.getState().entities.map((entity) => entity.id)).toEqual(['ent-b'])
    expect(useStudioStore.getState().claims.map((claim) => claim.id)).toEqual(['claim-b'])
  })

  it('keeps items re-created after a tombstone via the storage fallback path', () => {
    useStudioStore.setState({ entities: [ENTITY_A, ENTITY_B], claims: [CLAIM_A, CLAIM_B] })

    const capturedChannels: FakeBroadcastChannel6[] = []
    class FakeBroadcastChannel6 {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel6)
    initCrossTabSync()
    const fakeChannel = capturedChannels[0]
    expect(fakeChannel?.onmessage).not.toBeNull()

    fakeChannel?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: { entities: [ENTITY_B], claims: [CLAIM_B] },
        deletedEntityIds: ['ent-a'],
        deletedClaimIds: ['claim-a'],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)
    expect(useStudioStore.getState().entities.map((entity) => entity.id)).toEqual(['ent-b'])

    // Another tab re-created ent-a after the deletion: the tombstone must not
    // swallow the newer item arriving through the tombstone-less storage path.
    const recreatedEntity = { ...ENTITY_A, updatedAt: RECREATED_AFTER_DELETE_TIME }
    const recreatedClaim = { ...CLAIM_A, updatedAt: RECREATED_AFTER_DELETE_TIME }
    const applied = applyRemoteEnvelope({ entities: [recreatedEntity], claims: [recreatedClaim] })
    expect(applied).toBe(true)
    expect(useStudioStore.getState().entities.map((entity) => entity.id).sort()).toEqual(['ent-a', 'ent-b'])
    expect(useStudioStore.getState().claims.map((claim) => claim.id).sort()).toEqual(['claim-a', 'claim-b'])
  })
  it('strips links targeting remotely deleted entities', () => {
    const entityLinkedToB = { ...ENTITY_A, links: [{ targetId: 'ent-b', relation: 'related' }] }
    useStudioStore.setState({ entities: [entityLinkedToB, ENTITY_B], claims: [] })

    const capturedChannels: FakeBroadcastChannel7[] = []
    class FakeBroadcastChannel7 {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        capturedChannels.push(this)
      }
      close = (): void => { this.onmessage = null }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel7)
    initCrossTabSync()
    const fakeChannel = capturedChannels[0]
    expect(fakeChannel?.onmessage).not.toBeNull()

    fakeChannel?.onmessage?.({
      data: {
        origin: 'tab-a-origin',
        payload: { entities: [entityLinkedToB], claims: [] },
        deletedEntityIds: ['ent-b'],
        deletedClaimIds: [],
        timestamp: DELETE_BROADCAST_TIME,
      },
    } as MessageEvent)

    const state = useStudioStore.getState()
    expect(state.entities.map((entity) => entity.id)).toEqual(['ent-a'])
    expect(state.entities[0]?.links).toEqual([])
  })


  it('refuses cross-tab corpus updates during an encryption migration', () => {
    localStorage.setItem(AT_REST_MIGRATION_KEY, 'another-tab')
    try {
      expect(
        applyRemoteEnvelope({ entities: [ENTITY_B], claims: [] }, 'another-tab-origin'),
      ).toBe(false)
      expect(useStudioStore.getState().entities).toEqual([])
    } finally {
      localStorage.removeItem(AT_REST_MIGRATION_KEY)
    }
  })
})
