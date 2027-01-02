/**
 * Bridge contract (#1139): propose_* tools are opt-in, validated, and never
 * write to the bundle. Proposals are append-only payloads for studio review.
 */
import {
  LibraryIndex,
  computeBundleDigest,
  computeConceptRevision,
  parseProposalBatch,
  type BundleConcept,
} from 'dks-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bridgeToolDefinitions, callTool, isBridgeEnabled } from './tool-definitions.js'

const concepts: BundleConcept[] = [
  {
    id: 'alpha', name: 'Alpha', type: 'Project', description: '', content: '',
    tags: [], trustTier: 'human-reviewed', sources: [], claims: [], relatedIds: ['beta'],
  },
  {
    id: 'beta', name: 'Beta', type: 'Concept', description: '', content: '',
    tags: [], trustTier: 'unverified', sources: [], claims: [], relatedIds: [],
  },
]

const index = new LibraryIndex(concepts)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('bridge gate', () => {
  it('is disabled by default', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', '')
    expect(isBridgeEnabled()).toBe(false)
    expect(bridgeToolDefinitions()).toEqual([])
  })

  it('refuses propose_* calls when disabled', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', '')
    const result = callTool('propose_claim', { entityRef: 'alpha', statement: 'X' }, index)
    expect(result.isError).toBe(true)
  })

  it('advertises three tools when enabled', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    expect(isBridgeEnabled()).toBe(true)
    expect(bridgeToolDefinitions().map((t) => t.name).sort()).toEqual([
      'propose_claim',
      'propose_entity',
      'propose_link',
    ])
  })
})

describe('proposals', () => {
  it('builds a claim proposal anchored to a concept', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const result = callTool('propose_claim', { entityRef: 'Alpha', statement: 'Alpha scales' }, index)
    expect(result.isError).not.toBe(true)
    const text = (result.content as Array<{ text: string }>)[0]?.text ?? '{}'
    const payload = JSON.parse(text) as { kind: string; requiresReview: boolean; proposal: { entityId: string } }
    expect(payload.kind).toBe('claim')
    expect(payload.requiresReview).toBe(true)
    expect(payload.proposal.entityId).toBe('alpha')
  })

  it('builds entity and link proposals without touching the bundle', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const sizeBefore = index.size
    const entity = callTool('propose_entity', { name: 'Gamma' }, index)
    expect(entity.isError).not.toBe(true)
    const link = callTool('propose_link', { from: 'alpha', to: 'beta', relation: 'extends' }, index)
    expect(link.isError).not.toBe(true)
    expect(index.size).toBe(sizeBefore)
  })

  it('validates args before proposing', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    expect(callTool('propose_claim', { entityRef: '', statement: '' }, index).isError).toBe(true)
    expect(callTool('propose_link', { from: 'alpha', to: 'ghost', relation: 'x' }, index).isError).toBe(true)
  })
})

describe('proposal batch envelope (#1466)', () => {
  const parseResult = (result: { content?: unknown }): unknown => {
    const text = (result.content as Array<{ text: string }>)[0]?.text ?? '{}'
    return JSON.parse(text)
  }

  it('emits every proposal kind as one importable shared batch', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const results = [
      callTool('propose_claim', { entityRef: 'alpha', statement: 'Alpha scales' }, index),
      callTool('propose_entity', { name: 'Gamma', description: 'New' }, index),
      callTool('propose_link', { from: 'alpha', to: 'beta', relation: 'extends' }, index),
    ]
    for (const result of results) {
      const parsed = parseProposalBatch(parseResult(result))
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      expect(parsed.invalidItems).toEqual([])
      expect(parsed.batch.proposals).toHaveLength(1)
      expect(parsed.batch.requiresReview).toBe(true)
      expect(parsed.batch.source.bundleDigest).toBe(computeBundleDigest(index.all()))
      expect(parsed.batch.source.bundleId).toMatch(/^bundle-[0-9a-f]{12}$/)
    }
  })

  it('binds each item to its source concept revision', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const payload = parseResult(
      callTool('propose_claim', { entityRef: 'Alpha', statement: 'Alpha scales' }, index),
    )
    const parsed = parseProposalBatch(payload)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const item = parsed.batch.proposals[0]
    expect(item?.source).toEqual({
      conceptId: 'alpha',
      conceptName: 'Alpha',
      conceptRevision: computeConceptRevision(index.getById('alpha') as BundleConcept),
    })
    // The legacy trio an existing consumer reads is still present.
    expect(payload).toMatchObject({ kind: 'claim', requiresReview: true })
  })

  it('anchors an entity proposal to the bundle only', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const parsed = parseProposalBatch(
      parseResult(callTool('propose_entity', { name: 'Gamma' }, index)),
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.batch.proposals[0]?.source).toBeUndefined()
    expect(parsed.batch.proposals[0]?.payload).toMatchObject({ kind: 'entity', name: 'Gamma' })
  })

  it('never carries a producer verification label into the payload', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const parsed = parseProposalBatch(
      parseResult(
        callTool(
          'propose_claim',
          { entityRef: 'alpha', statement: 'Alpha scales', verification: 'verified', confidence: 1 },
          index,
        ),
      ),
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const payload = parsed.batch.proposals[0]?.payload as Record<string, unknown>
    expect(payload.verification).toBeUndefined()
  })

  it('leaves the served bundle untouched', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const before = computeBundleDigest(index.all())
    callTool('propose_claim', { entityRef: 'alpha', statement: 'Alpha scales' }, index)
    callTool('propose_link', { from: 'alpha', to: 'beta', relation: 'extends' }, index)
    expect(computeBundleDigest(index.all())).toBe(before)
    expect(index.getById('alpha')?.claims).toEqual([])
    expect(index.getById('alpha')?.relatedIds).toEqual(['beta'])
  })

  it('carries the bundle version when the server knows it', () => {
    vi.stubEnv('DKS_MCP_BRIDGE', 'propose')
    const parsed = parseProposalBatch(
      parseResult(
        callTool('propose_entity', { name: 'Gamma' }, index, { okfVersion: '0.2.1' }),
      ),
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.batch.source.bundleVersion).toBe('0.2.1')
  })
})
