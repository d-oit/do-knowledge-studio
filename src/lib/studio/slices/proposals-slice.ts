/**
 * Synthesis proposal slice (#1057).
 *
 * Proposals live in their own slice so the inbox can persist, sync and render
 * without any of it touching `entities` or `claims`. Accepting runs through the
 * existing entity and claim actions, which means a single Undo reverses the
 * accept exactly like a manual edit (ADR 054).
 */
import type { SynthesisProposal } from '@/lib/synthesis/types'
import type { Entity } from '../types'
import type { StudioState } from '../store-types'
import type { StudioSlice } from './slice-types'
import { generateId } from './claims-slice'

/** Keys owned by the proposal slice. */
export type ProposalsSlice = Pick<
  StudioState,
  'proposals' | 'addProposals' | 'acceptProposal' | 'rejectProposal' | 'setProposalStatus'
>

/** Applies a status change to one proposal, leaving the rest untouched. */
const withStatus = (
  proposals: SynthesisProposal[],
  id: string,
  status: SynthesisProposal['status'],
): SynthesisProposal[] =>
  proposals.map((proposal) => (proposal.id === id ? { ...proposal, status } : proposal))

/** Builds the entity an accepted entity proposal creates. */
const toEntity = (proposal: Extract<SynthesisProposal, { kind: 'entity' }>): Entity => {
  const now = new Date().toISOString()
  return {
    id: generateId(),
    name: proposal.name,
    type: proposal.entityType,
    description: proposal.description,
    content: '',
    tags: [],
    createdAt: now,
    updatedAt: now,
    links: [],
  }
}

/** Log tag for proposal-slice diagnostics. */
const PROPOSAL_LOG_TAG = 'proposals'

/**
 * Appends the proposals whose id is not stored yet.
 *
 * Import is content-addressed, so re-importing the same file must be a no-op:
 * an existing record keeps its Accept/Reject status and its import provenance
 * instead of being replaced by a fresh pending copy (#1466).
 */
const mergeNewProposals = (
  stored: SynthesisProposal[],
  incoming: SynthesisProposal[],
): SynthesisProposal[] => {
  const seen = new Set(stored.map((proposal) => proposal.id))
  const fresh = incoming.filter((proposal) => {
    if (seen.has(proposal.id)) return false
    seen.add(proposal.id)
    return true
  })
  return fresh.length === 0 ? stored : [...fresh, ...stored]
}

/**
 * Writes one accepted link through the canonical entity action.
 *
 * Only the source entity gains the relation (the graph is traversed
 * undirected, so the connection is visible from both sides); no reciprocal
 * relation is invented, because a relation label is directional. The write is
 * one `commitEntity`, which is one Undo step. A missing endpoint leaves the
 * proposal pending and logs, rather than writing a dangling link.
 * @param proposal - Accepted link proposal.
 * @param get - Store getter.
 * @returns False when nothing could be written.
 */
const acceptLinkProposal = (
  proposal: Extract<SynthesisProposal, { kind: 'link' }>,
  get: () => StudioState,
): boolean => {
  const source = get().entities.find((entity) => entity.id === proposal.noteId)
  const target = get().entities.find((entity) => entity.id === proposal.targetEntityId)
  if (source === undefined || target === undefined) {
    console.error(
      `${PROPOSAL_LOG_TAG}: link proposal ${proposal.id} has a missing endpoint; left pending.`,
    )
    return false
  }
  const present = source.links.some(
    (link) => link.targetId === target.id && link.relation === proposal.relation,
  )
  if (!present) {
    get().commitEntity({
      ...source,
      links: [...source.links, { targetId: target.id, relation: proposal.relation }],
      updatedAt: new Date().toISOString(),
    })
  }
  return true
}

/** Builds the proposal slice of the studio store. */
export const createProposalsSlice: StudioSlice<ProposalsSlice> = (set, get) => ({
  proposals: [],

  addProposals: (proposals) => {
    if (proposals.length === 0) return
    set((state) => ({ proposals: mergeNewProposals(state.proposals, proposals) }))
  },

  setProposalStatus: (id, status) => {
    set((state) => ({ proposals: withStatus(state.proposals, id, status) }))
  },

  /**
   * Creates the entity or claim a proposal describes.
   *
   * A non-pending proposal is ignored: accepting twice must not create two
   * records, and a rejected proposal must not be resurrected by a stale click.
   */
  acceptProposal: (id) => {
    const proposal = get().proposals.find((candidate) => candidate.id === id)
    if (proposal === undefined || proposal.status !== 'pending') return
    if (proposal.kind === 'entity') {
      // `commitEntity` pushes one history snapshot, so Undo removes the new
      // entity without touching the proposal record itself.
      get().commitEntity(toEntity(proposal))
    } else if (proposal.kind === 'link') {
      if (!acceptLinkProposal(proposal, get)) return
    } else {
      get().addClaim({
        entityId: proposal.noteId,
        statement: proposal.statement,
        ...(proposal.evidence === '' ? {} : { evidence: proposal.evidence }),
        confidence: proposal.confidence,
        // Imported statements are unverified whatever confidence or producer
        // label the batch carried (#1466); provenance says where they came from.
        verification: 'unverified',
        source:
          proposal.origin === undefined
            ? `ai:${proposal.model}`
            : `mcp:${proposal.origin.bundleId}`,
      })
    }
    set((state) => ({ proposals: withStatus(state.proposals, id, 'accepted') }))
  },

  rejectProposal: (id) => {
    set((state) => ({ proposals: withStatus(state.proposals, id, 'rejected') }))
  },
})
