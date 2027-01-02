/**
 * Offline MCP proposal import (#1466).
 *
 * The preview is the only place imported text is interpreted, so every case
 * here is an outcome the reviewer sees: `add`, `skip` or `refuse`. Nothing in
 * this module touches entities, claims or links — that is the store's accept
 * path, which the store tests cover.
 */
import {
  buildBundleSource,
  buildProposalBatch,
  buildProposalItem,
  type ProposalBatch,
  type ProposalItem,
} from 'dks-core'
import { describe, expect, it } from 'vitest'
import type { Claim, Entity } from '@/lib/studio/types'
import type { ClaimProposal, SynthesisProposal } from './types'
import { buildImportPreview } from './mcp-import'

const CONCEPTS = [
  {
    id: 'alpha',
    name: 'Alpha',
    type: 'Concept',
    description: '',
    content: 'Alpha body',
    tags: [],
    trustTier: 'unverified' as const,
    sources: [],
    claims: [],
    relatedIds: [],
  },
  {
    id: 'beta',
    name: 'Beta',
    type: 'Concept',
    description: '',
    content: 'Beta body',
    tags: [],
    trustTier: 'unverified' as const,
    sources: [],
    claims: [],
    relatedIds: [],
  },
]

const SOURCE = buildBundleSource(CONCEPTS, '0.2.1')
const PROPOSED_AT = '2027-01-01T00:00:00.000Z'

const entity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e-alpha',
  name: 'Alpha',
  type: 'concept',
  description: '',
  content: '',
  tags: [],
  createdAt: PROPOSED_AT,
  updatedAt: PROPOSED_AT,
  links: [],
  ...overrides,
})

const claim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c-1',
  entityId: 'e-alpha',
  statement: 'Alpha scales',
  verification: 'unverified',
  confidence: 0.5,
  createdAt: PROPOSED_AT,
  updatedAt: PROPOSED_AT,
  version: 1,
  editHistory: [],
  ...overrides,
})

const claimItem = (statement = 'Alpha scales'): ProposalItem =>
  buildProposalItem({
    proposedAt: PROPOSED_AT,
    payload: { kind: 'claim', statement, confidence: 1 },
    source: { conceptId: 'alpha', conceptName: 'Alpha', conceptRevision: 'rev-1' },
    evidence: 'Alpha body',
    provider: 'mcp',
    model: 'dks-mcp',
  })

const linkItem = (from = 'alpha', to = 'beta'): ProposalItem =>
  buildProposalItem({
    proposedAt: PROPOSED_AT,
    payload: {
      kind: 'link',
      sourceConceptId: from,
      targetConceptId: to,
      targetConceptName: to === 'alpha' ? 'Alpha' : 'Beta',
      relation: 'extends',
    },
    source: { conceptId: from, conceptName: from === 'alpha' ? 'Alpha' : 'Beta', conceptRevision: 'rev-1' },
  })

const entityItem = (name = 'Gamma', entityType = 'concept'): ProposalItem =>
  buildProposalItem({
    proposedAt: PROPOSED_AT,
    payload: { kind: 'entity', name, entityType },
  })

const batch = (items: ProposalItem[]): ProposalBatch =>
  buildProposalBatch({ source: SOURCE, items, createdAt: PROPOSED_AT })

const json = (items: ProposalItem[]): string => JSON.stringify(batch(items))

const context = (overrides: {
  entities?: Entity[]
  claims?: Claim[]
  proposals?: SynthesisProposal[]
} = {}) => ({
  entities: overrides.entities ?? [entity(), entity({ id: 'e-beta', name: 'Beta' })],
  claims: overrides.claims ?? [],
  proposals: overrides.proposals ?? [],
})

const importedClaimProposal = (overrides: Partial<ClaimProposal> = {}): ClaimProposal => ({
  kind: 'claim',
  id: claimItem().id,
  noteId: 'e-alpha',
  noteName: 'Alpha',
  statement: 'Alpha scales',
  entityName: 'Alpha',
  evidence: 'Alpha body',
  confidence: 1,
  model: 'dks-mcp',
  provider: 'mcp',
  createdAt: PROPOSED_AT,
  status: 'pending',
  duplicateOf: null,
  origin: {
    batchId: batch([claimItem()]).batchId,
    bundleId: SOURCE.bundleId,
    bundleDigest: SOURCE.bundleDigest,
    conceptId: 'alpha',
  },
  ...overrides,
})

describe('buildImportPreview — document level', () => {
  it('refuses text that is not JSON', () => {
    expect(buildImportPreview('not json', context())).toMatchObject({ ok: false, reason: 'not-json' })
  })

  it('refuses a JSON value that is not an object', () => {
    expect(buildImportPreview('[1,2]', context())).toMatchObject({ ok: false, reason: 'not-object' })
  })

  it('refuses a foreign document with a stable reason', () => {
    const result = buildImportPreview(JSON.stringify({ format: 'okf-bundle' }), context())
    expect(result).toMatchObject({ ok: false, reason: 'wrong-format' })
  })

  it('refuses an unsupported envelope version before reading items', () => {
    const doc = { ...batch([claimItem()]), schemaVersion: '9' }
    const result = buildImportPreview(JSON.stringify(doc), context())
    expect(result).toMatchObject({ ok: false, reason: 'unsupported-version' })
    if (result.ok) return
    expect(result.message).toContain('"9"')
  })

  it('imports an MCP tool result saved verbatim, legacy fields and all', () => {
    // Mirrors the shape `proposal()` in packages/dks-mcp returns (#1466): the
    // batch plus the legacy `kind` / `proposal` fields an older consumer reads.
    const doc = {
      kind: 'claim',
      proposedAt: PROPOSED_AT,
      proposal: { entityId: 'alpha', entityName: 'Alpha', statement: 'Alpha scales' },
      ...batch([claimItem()]),
    }
    const result = buildImportPreview(JSON.stringify(doc), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.addCount).toBe(1)
    expect(result.items[0]?.proposal).toMatchObject({ kind: 'claim', noteId: 'e-alpha' })
  })

  it('refuses a bare legacy tool result, which carries no shared envelope', () => {
    // Deliberate: a pre-#1466 result has no batch identity or bundle digest,
    // so it cannot be traced to what was proposed against. It is refused by
    // name instead of being silently upgraded into a proposal.
    const legacy = {
      kind: 'claim',
      requiresReview: true,
      proposedAt: PROPOSED_AT,
      proposal: { entityId: 'alpha', entityName: 'Alpha', statement: 'Alpha scales' },
    }
    const result = buildImportPreview(JSON.stringify(legacy), context())
    expect(result).toMatchObject({ ok: false, reason: 'wrong-format' })
  })

  it('refuses a file above the size cap before parsing', () => {
    expect(buildImportPreview('x'.repeat(2_000_000), context())).toMatchObject({
      ok: false,
      reason: 'too-large',
    })
  })
})

describe('buildImportPreview — claim proposals', () => {
  it('previews a claim the reviewer can accept, bound to the local entity', () => {
    const result = buildImportPreview(json([claimItem()]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.source.bundleVersion).toBe('0.2.1')
    expect(result.items).toHaveLength(1)
    const item = result.items[0]
    expect(item?.disposition).toBe('add')
    expect(item?.proposal).toMatchObject({
      kind: 'claim',
      noteId: 'e-alpha',
      noteName: 'Alpha',
      statement: 'Alpha scales',
      status: 'pending',
      provider: 'mcp',
    })
    expect(item?.reasons).toEqual([])
    expect(result.addCount).toBe(1)
  })

  it('refuses a claim whose source concept is absent locally', () => {
    const result = buildImportPreview(json([claimItem()]), context({ entities: [] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('refuse')
    expect(result.items[0]?.reasons).toContain('absent-source-concept')
    expect(result.items[0]?.proposal).toBeNull()
    expect(result.refuseCount).toBe(1)
  })

  it('refuses an ambiguous source concept instead of guessing', () => {
    const result = buildImportPreview(
      json([claimItem()]),
      context({ entities: [entity(), entity({ id: 'e-alpha-2' })] }),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.reasons).toContain('ambiguous-source-concept')
    expect(result.items[0]?.disposition).toBe('refuse')
  })

  it('flags a claim that already exists on the entity without refusing it', () => {
    const result = buildImportPreview(json([claimItem()]), context({ claims: [claim()] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    expect(result.items[0]?.reasons).toContain('existing-claim')
  })

  it('flags a claim with no evidence as review-required', () => {
    const noEvidence = buildProposalItem({
      proposedAt: PROPOSED_AT,
      payload: { kind: 'claim', statement: 'Alpha scales' },
      source: { conceptId: 'alpha', conceptName: 'Alpha' },
    })
    const result = buildImportPreview(json([noEvidence]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    expect(result.items[0]?.reasons).toContain('missing-evidence')
  })

  it('refuses a recomputed id that does not match the item content', () => {
    const tampered = { ...claimItem(), id: 'proposal-0000000000000000' }
    const result = buildImportPreview(JSON.stringify(batch([tampered])), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('refuse')
    expect(result.items[0]?.reasons).toContain('integrity')
  })

  it('refuses a repeated item id inside one file', () => {
    const item = claimItem()
    const result = buildImportPreview(JSON.stringify(batch([item, item])), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    expect(result.items[1]?.disposition).toBe('refuse')
    expect(result.items[1]?.reasons).toContain('duplicate-item')
  })

  it('reports an invalid item as refused instead of sinking the file', () => {
    const doc = batch([claimItem()])
    const broken = JSON.stringify({
      ...doc,
      proposals: [doc.proposals[0], { id: 'proposal-x', requiresReview: true }],
    })
    const result = buildImportPreview(broken, context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items).toHaveLength(2)
    expect(result.items[1]?.disposition).toBe('refuse')
    expect(result.items[1]?.reasons).toContain('invalid-item')
    expect(result.addCount).toBe(1)
  })
})

describe('buildImportPreview — entity proposals', () => {
  it('anchors an entity proposal to the batch, not to a note', () => {
    const result = buildImportPreview(json([entityItem()]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    const proposal = result.items[0]?.proposal
    expect(proposal).toMatchObject({ kind: 'entity', name: 'Gamma', entityType: 'concept' })
    // Anchored to the batch it came from, never to an unrelated open note.
    expect(proposal?.noteName).toContain(SOURCE.bundleId)
    expect(proposal?.noteId).toBe(batch([entityItem()]).batchId)
  })

  it('flags an entity name that already exists', () => {
    const result = buildImportPreview(json([entityItem('Alpha')]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.reasons).toContain('existing-entity')
  })

  it('flags an entity type the studio does not know, without accepting it silently', () => {
    const result = buildImportPreview(json([entityItem('Gamma', 'roadmap')]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    expect(result.items[0]?.reasons).toContain('unknown-entity-type')
  })
})

describe('buildImportPreview — link proposals', () => {
  it('previews a link between two local entities', () => {
    const result = buildImportPreview(json([linkItem()]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    expect(result.items[0]?.proposal).toMatchObject({
      kind: 'link',
      noteId: 'e-alpha',
      targetEntityId: 'e-beta',
      relation: 'extends',
    })
  })

  it('refuses a self link', () => {
    const result = buildImportPreview(json([linkItem('alpha', 'alpha')]), context())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('refuse')
    expect(result.items[0]?.reasons).toContain('self-link')
  })

  it('skips a link the source entity already has', () => {
    const result = buildImportPreview(
      json([linkItem()]),
      context({ entities: [entity({ links: [{ targetId: 'e-beta', relation: 'extends' }] }), entity({ id: 'e-beta', name: 'Beta' })] }),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('skip')
    expect(result.items[0]?.reasons).toContain('duplicate-link')
  })

  it('flags a link that would close a directed cycle', () => {
    // Alpha -> Beta -> Gamma already exists; Gamma -> Alpha would close it.
    const entities = [
      entity({ links: [{ targetId: 'e-beta', relation: 'extends' }] }),
      entity({ id: 'e-beta', name: 'Beta', links: [{ targetId: 'e-gamma', relation: 'extends' }] }),
      entity({ id: 'e-gamma', name: 'Gamma' }),
    ]
    const result = buildImportPreview(json([linkItem('gamma', 'alpha')]), context({ entities }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('add')
    expect(result.items[0]?.reasons).toContain('cycle-risk')
  })

  it('refuses a link whose target concept is absent', () => {
    const result = buildImportPreview(
      json([linkItem()]),
      context({ entities: [entity()] }),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('refuse')
    expect(result.items[0]?.reasons).toContain('absent-target-concept')
  })
})

describe('buildImportPreview — idempotency', () => {
  it('skips a proposal that is already in the inbox and keeps its status', () => {
    const existing = importedClaimProposal({ status: 'accepted' })
    const result = buildImportPreview(json([claimItem()]), context({ proposals: [existing] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('skip')
    expect(result.items[0]?.reasons).toContain('already-imported')
    // One sentence per outcome: a repeated code would break React keys and
    // read as two separate findings.
    expect(new Set(result.items[0]?.reasons).size).toBe(result.items[0]?.reasons.length)
    expect(result.items[0]?.proposal).toBeNull()
    expect(result.skipCount).toBe(1)
    expect(result.addCount).toBe(0)
  })

  it('reports a re-import from a different bundle revision', () => {
    const existing = importedClaimProposal({
      origin: {
        batchId: 'batch-old',
        bundleId: 'bundle-old',
        bundleDigest: 'fnv1a-old',
        conceptId: 'alpha',
        conceptRevision: 'rev-old',
      },
    })
    const result = buildImportPreview(json([claimItem()]), context({ proposals: [existing] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('skip')
    expect(result.items[0]?.reasons).toContain('revision-differs')
  })

  it('does not resurrect a rejected proposal on re-import', () => {
    const existing = importedClaimProposal({ status: 'rejected' })
    const result = buildImportPreview(json([claimItem()]), context({ proposals: [existing] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]?.disposition).toBe('skip')
    // The preview never carries a replacement record, so the rejected status
    // cannot be reset by Add.
    expect(result.items[0]?.proposal).toBeNull()
  })
})
