/**
 * Shared proposal-batch contract (#1466).
 *
 * The producer (`dks-mcp`) and the consumer (Studio) validate the same
 * envelope, so the tests here are the contract: version refusal, bounded
 * payloads, content-addressed identity and the link-validity helpers the
 * preview relies on.
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_PROPOSAL_BATCH_ITEMS,
  MAX_PROPOSAL_STATEMENT_CHARS,
  PROPOSAL_BATCH_FORMAT,
  PROPOSAL_BATCH_SCHEMA_VERSION,
  buildBundleSource,
  buildProposalBatch,
  buildProposalItem,
  computeBundleDigest,
  computeConceptRevision,
  computeProposalItemId,
  parseProposalBatch,
  stableDigest,
  wouldCloseLinkCycle,
} from './proposal-envelope.js'
import type { BundleConcept } from './types.js'

const concept = (overrides: Partial<BundleConcept> = {}): BundleConcept => ({
  id: 'alpha',
  name: 'Alpha',
  type: 'Concept',
  description: 'First',
  content: 'Alpha body',
  tags: ['one'],
  trustTier: 'unverified',
  sources: [],
  claims: [],
  relatedIds: [],
  ...overrides,
})

const CONCEPTS = [concept(), concept({ id: 'beta', name: 'Beta', content: 'Beta body' })]

const claimItem = (overrides: { statement?: string; conceptId?: string } = {}) =>
  buildProposalItem({
    proposedAt: '2027-01-01T00:00:00.000Z',
    payload: { kind: 'claim', statement: overrides.statement ?? 'Alpha scales' },
    source: {
      conceptId: overrides.conceptId ?? 'alpha',
      conceptName: 'Alpha',
      conceptRevision: computeConceptRevision(CONCEPTS[0] as BundleConcept),
    },
  })

describe('stableDigest', () => {
  it('is deterministic and hex', () => {
    expect(stableDigest('abc')).toBe(stableDigest('abc'))
    expect(stableDigest('abc')).toMatch(/^[0-9a-f]{16}$/)
  })

  it('separates different content', () => {
    expect(stableDigest('abc')).not.toBe(stableDigest('abd'))
  })
})

describe('bundle provenance', () => {
  it('is order independent and content bound', () => {
    const forward = computeBundleDigest(CONCEPTS)
    const reversed = computeBundleDigest([...CONCEPTS].reverse())
    expect(forward).toBe(reversed)
    expect(computeBundleDigest([CONCEPTS[0] as BundleConcept])).not.toBe(forward)
  })

  it('derives a stable bundle id from the digest', () => {
    const source = buildBundleSource(CONCEPTS, '0.2.1')
    expect(source.bundleDigest).toBe(computeBundleDigest(CONCEPTS))
    expect(source.bundleId).toBe(buildBundleSource([...CONCEPTS].reverse()).bundleId)
    expect(source.bundleVersion).toBe('0.2.1')
    expect(source.conceptCount).toBe(2)
  })

  it('changes the concept revision when the concept content changes', () => {
    expect(computeConceptRevision(CONCEPTS[0] as BundleConcept)).toBe(
      computeConceptRevision(concept()),
    )
    expect(computeConceptRevision(CONCEPTS[0] as BundleConcept)).not.toBe(
      computeConceptRevision(concept({ content: 'Alpha body changed' })),
    )
  })
})

describe('buildProposalItem', () => {
  it('carries review-required provenance and a content-addressed id', () => {
    const item = claimItem()
    expect(item.requiresReview).toBe(true)
    expect(item.payload.kind).toBe('claim')
    expect(item.id).toBe(computeProposalItemId(item))
    expect(item.id).toMatch(/^proposal-[0-9a-f]{16}$/)
  })

  it('gives identical content the same id and different content a different one', () => {
    expect(claimItem().id).toBe(claimItem().id)
    expect(claimItem({ statement: 'Alpha shrinks' }).id).not.toBe(claimItem().id)
  })

  it('never accepts a verification claim in the payload (stays unverified)', () => {
    const item = claimItem()
    expect(Object.keys(item.payload)).not.toContain('verification')
  })
})

describe('parseProposalBatch', () => {
  const batch = buildProposalBatch({
    source: buildBundleSource(CONCEPTS),
    items: [claimItem()],
    createdAt: '2027-01-01T00:00:00.000Z',
  })

  it('accepts a batch the producer built', () => {
    const parsed = parseProposalBatch(batch)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.items).toHaveLength(1)
    expect(parsed.invalidItems).toEqual([])
    expect(parsed.batch.format).toBe(PROPOSAL_BATCH_FORMAT)
    expect(parsed.batch.schemaVersion).toBe(PROPOSAL_BATCH_SCHEMA_VERSION)
    expect(parsed.batch.batchId).toBe(batch.batchId)
  })

  it('accepts a batch that also carries unknown top-level keys', () => {
    const withLegacy = { ...batch, kind: 'claim', proposal: { statement: 'x' } }
    expect(parseProposalBatch(withLegacy).ok).toBe(true)
  })

  it('refuses a non-object', () => {
    expect(parseProposalBatch('nope')).toMatchObject({ ok: false, reason: 'not-object' })
    expect(parseProposalBatch(null)).toMatchObject({ ok: false, reason: 'not-object' })
    expect(parseProposalBatch([])).toMatchObject({ ok: false, reason: 'not-object' })
  })

  it('refuses a foreign document', () => {
    expect(parseProposalBatch({ ...batch, format: 'okf-bundle' })).toMatchObject({
      ok: false,
      reason: 'wrong-format',
    })
  })

  it('refuses an unsupported version before reading items', () => {
    const result = parseProposalBatch({ ...batch, schemaVersion: '2' })
    expect(result).toMatchObject({ ok: false, reason: 'unsupported-version' })
    if (result.ok) return
    expect(result.message).toContain('"2"')
  })

  it('refuses a missing version', () => {
    const { schemaVersion: _dropped, ...withoutVersion } = batch
    expect(parseProposalBatch(withoutVersion)).toMatchObject({
      ok: false,
      reason: 'unsupported-version',
    })
  })

  it('refuses an empty proposals list', () => {
    expect(parseProposalBatch({ ...batch, proposals: [] })).toMatchObject({
      ok: false,
      reason: 'schema',
    })
  })

  it('refuses more items than the cap', () => {
    const items = Array.from({ length: MAX_PROPOSAL_BATCH_ITEMS + 1 }, (_, index) =>
      buildProposalItem({
        proposedAt: '2027-01-01T00:00:00.000Z',
        payload: { kind: 'entity', name: `Entity ${index}` },
      }),
    )
    const oversized = buildProposalBatch({
      source: buildBundleSource(CONCEPTS),
      items,
      createdAt: '2027-01-01T00:00:00.000Z',
    })
    expect(parseProposalBatch(oversized)).toMatchObject({ ok: false, reason: 'too-many-items' })
  })

  it('reports an invalid item instead of accepting it', () => {
    const invalid = {
      ...batch,
      proposals: [{ ...claimItem(), payload: { kind: 'claim', statement: '' } }],
    }
    const parsed = parseProposalBatch(invalid)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.items).toEqual([])
    expect(parsed.invalidItems).toHaveLength(1)
    expect(parsed.invalidItems[0]?.index).toBe(0)
  })

  it('rejects an oversized statement', () => {
    const parsed = parseProposalBatch({
      ...batch,
      proposals: [
        {
          ...claimItem(),
          id: 'proposal-huge',
          payload: { kind: 'claim', statement: 'x'.repeat(MAX_PROPOSAL_STATEMENT_CHARS + 1) },
        },
      ],
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.items).toEqual([])
    expect(parsed.invalidItems).toHaveLength(1)
  })

  it('rejects an unknown payload kind', () => {
    const parsed = parseProposalBatch({
      ...batch,
      proposals: [{ ...claimItem(), payload: { kind: 'script', code: 'rm -rf /' } }],
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.invalidItems).toHaveLength(1)
  })

  it('rejects a proposal without requiresReview', () => {
    const parsed = parseProposalBatch({
      ...batch,
      proposals: [{ ...claimItem(), requiresReview: false }],
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.invalidItems).toHaveLength(1)
  })
})

describe('wouldCloseLinkCycle', () => {
  const edges = [
    { sourceId: 'a', targetId: 'b' },
    { sourceId: 'b', targetId: 'c' },
  ]

  it('flags a link that closes a directed loop', () => {
    expect(wouldCloseLinkCycle(edges, 'c', 'a')).toBe(true)
  })

  it('allows a forward link and a self link is handled by the caller', () => {
    expect(wouldCloseLinkCycle(edges, 'a', 'c')).toBe(false)
    expect(wouldCloseLinkCycle(edges, 'd', 'a')).toBe(false)
  })
})
