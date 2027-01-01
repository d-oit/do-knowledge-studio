import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStudioStore } from '../store'
import type { ClaimProposal, EntityProposal, LinkProposal } from '@/lib/synthesis/types'
import type { Entity } from '../types'

const makeClaimProposal = (overrides: Partial<ClaimProposal> = {}): ClaimProposal => ({
  kind: 'claim',
  id: 'p-claim',
  noteId: 'note-1',
  noteName: 'Note',
  statement: 'The canonical copy stays local.',
  entityName: null,
  evidence: 'canonical copy',
  confidence: 0.7,
  model: 'test-model',
  provider: 'local',
  createdAt: '2026-03-03T00:00:00.000Z',
  status: 'pending',
  duplicateOf: null,
  ...overrides,
})

const makeEntityProposal = (overrides: Partial<EntityProposal> = {}): EntityProposal => ({
  kind: 'entity',
  id: 'p-entity',
  noteId: 'note-1',
  noteName: 'Note',
  name: 'Local-first software',
  entityType: 'concept',
  description: 'A concept',
  evidence: '',
  confidence: 0.5,
  model: 'test-model',
  provider: 'local',
  createdAt: '2026-03-03T00:00:00.000Z',
  status: 'pending',
  duplicateOf: null,
  ...overrides,
})

const resetStore = () => {
  useStudioStore.setState({
    entities: [],
    claims: [],
    proposals: [],
    entityHistory: [],
    historyIndex: -1,
  })
  useStudioStore.getState().pushHistory()
}

describe('proposal slice', () => {
  beforeEach(resetStore)

  it('stores proposals without touching the corpus', () => {
    useStudioStore.getState().addProposals([makeClaimProposal(), makeEntityProposal()])
    const state = useStudioStore.getState()
    expect(state.proposals).toHaveLength(2)
    expect(state.claims).toHaveLength(0)
    expect(state.entities).toHaveLength(0)
  })

  it('accepts a claim with model provenance and unverified status', () => {
    useStudioStore.getState().addProposals([makeClaimProposal()])
    useStudioStore.getState().acceptProposal('p-claim')
    const state = useStudioStore.getState()
    expect(state.claims).toHaveLength(1)
    expect(state.claims[0]).toMatchObject({
      entityId: 'note-1',
      statement: 'The canonical copy stays local.',
      evidence: 'canonical copy',
      confidence: 0.7,
      verification: 'unverified',
      source: 'ai:test-model',
    })
    expect(state.proposals[0]?.status).toBe('accepted')
  })

  it('accepts an entity proposal into the library', () => {
    useStudioStore.getState().addProposals([makeEntityProposal()])
    useStudioStore.getState().acceptProposal('p-entity')
    const state = useStudioStore.getState()
    expect(state.entities).toHaveLength(1)
    expect(state.entities[0]).toMatchObject({
      name: 'Local-first software',
      type: 'concept',
      description: 'A concept',
    })
  })

  it('ignores a second accept and a rejected proposal', () => {
    useStudioStore.getState().addProposals([
      makeClaimProposal(),
      makeClaimProposal({ id: 'p-rejected' }),
    ])
    useStudioStore.getState().rejectProposal('p-rejected')
    useStudioStore.getState().acceptProposal('p-claim')
    useStudioStore.getState().acceptProposal('p-claim')
    useStudioStore.getState().acceptProposal('p-rejected')
    const state = useStudioStore.getState()
    expect(state.claims).toHaveLength(1)
    expect(state.proposals.find((p) => p.id === 'p-rejected')?.status).toBe('rejected')
  })

  it('undoes an accept in one step, leaving the proposal record', () => {
    useStudioStore.getState().addProposals([makeClaimProposal(), makeEntityProposal()])
    useStudioStore.getState().acceptProposal('p-claim')
    useStudioStore.getState().acceptProposal('p-entity')
    expect(useStudioStore.getState().claims).toHaveLength(1)
    useStudioStore.getState().undo()
    expect(useStudioStore.getState().entities).toHaveLength(0)
    expect(useStudioStore.getState().proposals).toHaveLength(2)
    useStudioStore.getState().undo()
    expect(useStudioStore.getState().claims).toHaveLength(0)
  })
})

const ORIGIN = {
  batchId: 'batch-1',
  bundleId: 'bundle-abc123',
  bundleDigest: 'fnv1a-bundle',
  conceptId: 'alpha',
  conceptName: 'Alpha',
  conceptRevision: 'rev-1',
}

const importedClaim = (overrides: Partial<ClaimProposal> = {}): ClaimProposal => ({
  ...makeClaimProposal({
    id: 'mcp-claim',
    noteId: 'e-source',
    noteName: 'Source',
    statement: 'Imported statement',
    confidence: 1,
    model: 'dks-mcp',
    provider: 'mcp',
    origin: ORIGIN,
  }),
  ...overrides,
})

const makeLinkProposal = (overrides: Partial<LinkProposal> = {}): LinkProposal => ({
  kind: 'link',
  id: 'mcp-link',
  noteId: 'e-source',
  noteName: 'Source',
  targetEntityId: 'e-target',
  targetName: 'Target',
  relation: 'extends',
  evidence: '',
  confidence: 0,
  model: 'dks-mcp',
  provider: 'mcp',
  createdAt: '2027-01-01T00:00:00.000Z',
  status: 'pending',
  duplicateOf: null,
  origin: ORIGIN,
  ...overrides,
})

const makeEntityRecord = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e-source',
  name: 'Source',
  type: 'concept',
  description: '',
  content: '',
  tags: [],
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

describe('proposal import outcomes (#1466)', () => {
  beforeEach(() => {
    resetStore()
    useStudioStore.setState({
      entities: [
        makeEntityRecord(),
        makeEntityRecord({ id: 'e-target', name: 'Target' }),
      ],
    })
    useStudioStore.getState().pushHistory()
  })

  it('does not store the same proposal twice', () => {
    useStudioStore.getState().addProposals([importedClaim()])
    useStudioStore.getState().addProposals([importedClaim()])
    expect(useStudioStore.getState().proposals).toHaveLength(1)
  })

  it('never resets an existing Accept or Reject on re-import', () => {
    useStudioStore.getState().addProposals([importedClaim(), importedClaim({ id: 'mcp-rejected' })])
    useStudioStore.getState().acceptProposal('mcp-claim')
    useStudioStore.getState().rejectProposal('mcp-rejected')
    useStudioStore.getState().addProposals([importedClaim(), importedClaim({ id: 'mcp-rejected' })])
    const state = useStudioStore.getState()
    expect(state.proposals).toHaveLength(2)
    expect(state.proposals.find((p) => p.id === 'mcp-claim')?.status).toBe('accepted')
    expect(state.proposals.find((p) => p.id === 'mcp-rejected')?.status).toBe('rejected')
  })

  it('adds an imported link proposal without touching entities', () => {
    useStudioStore.getState().addProposals([makeLinkProposal()])
    expect(useStudioStore.getState().proposals).toHaveLength(1)
    expect(useStudioStore.getState().entities[0]?.links).toEqual([])
  })

  it('accepts a link through the canonical entity write, one undo step', () => {
    useStudioStore.getState().addProposals([makeLinkProposal()])
    useStudioStore.getState().acceptProposal('mcp-link')
    const source = useStudioStore.getState().entities.find((e) => e.id === 'e-source')
    expect(source?.links).toEqual([{ targetId: 'e-target', relation: 'extends' }])
    expect(useStudioStore.getState().proposals[0]?.status).toBe('accepted')
    useStudioStore.getState().undo()
    expect(useStudioStore.getState().entities.find((e) => e.id === 'e-source')?.links).toEqual([])
    expect(useStudioStore.getState().proposals[0]?.status).toBe('accepted')
  })

  it('does not duplicate a link that is already present', () => {
    useStudioStore.setState({
      entities: [
        makeEntityRecord({ links: [{ targetId: 'e-target', relation: 'extends' }] }),
        makeEntityRecord({ id: 'e-target', name: 'Target' }),
      ],
    })
    useStudioStore.getState().addProposals([makeLinkProposal()])
    useStudioStore.getState().acceptProposal('mcp-link')
    expect(
      useStudioStore.getState().entities.find((e) => e.id === 'e-source')?.links,
    ).toHaveLength(1)
    expect(useStudioStore.getState().proposals[0]?.status).toBe('accepted')
  })

  it('leaves a link proposal pending when an endpoint is gone', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    useStudioStore.setState({ entities: [makeEntityRecord()] })
    useStudioStore.getState().addProposals([makeLinkProposal()])
    useStudioStore.getState().acceptProposal('mcp-link')
    expect(useStudioStore.getState().proposals[0]?.status).toBe('pending')
    expect(useStudioStore.getState().entities[0]?.links).toEqual([])
    expect(consoleError).toHaveBeenCalled()
  })

  it('creates an imported claim unverified with MCP provenance', () => {
    useStudioStore.getState().addProposals([importedClaim()])
    useStudioStore.getState().acceptProposal('mcp-claim')
    const created = useStudioStore.getState().claims[0]
    expect(created).toMatchObject({
      entityId: 'e-source',
      statement: 'Imported statement',
      confidence: 1,
      verification: 'unverified',
      source: 'mcp:bundle-abc123',
    })
  })
})
