import { describe, it, expect } from 'vitest'
import {
  applyFetchOutcome,
  createDraftReceipt,
  markContextIncluded,
  redactResearchReceipt,
  type ResearchReceipt,
} from '@/lib/ai/research-receipt'
import { MAX_EVIDENCE_CHARS, MAX_PROPOSAL_TEXT_CHARS } from '@/lib/synthesis/schema'
import {
  buildClaimProposals,
  buildDraftNoteProposal,
  eligibleClaimSources,
} from './research-receipt-converters'

const NOTE = { id: 'note-1', name: 'Knowledge management' }

/** Receipt with one included source, one failed source and one refused source. */
const makeReceipt = (retainExcerpts = true): ResearchReceipt => {
  const draft = createDraftReceipt({
    query: 'what is a knowledge studio?',
    provider: 'openrouter',
    sessionId: 'session-1',
    turnId: 'turn-1',
    urls: ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'],
    retainExcerpts,
    id: 'receipt-1',
    now: '2027-01-01T00:00:00.000Z',
  })
  const settled = applyFetchOutcome(
    draft,
    [
      { url: 'https://example.com/a', title: 'A', content: 'Body of A', success: true },
      { url: 'https://example.com/b', title: '', content: '', success: false, error: 'HTTP 500' },
      { url: 'https://example.com/c', title: '', content: '', success: false, error: 'Blocked host' },
    ],
    '2027-01-01T00:00:01.000Z',
  )
  return markContextIncluded(
    settled,
    [{ url: 'https://example.com/a', title: 'A', content: 'Body of A', success: true }],
    { providerDisclosed: true, now: '2027-01-01T00:00:02.000Z' },
  )
}

describe('eligibleClaimSources', () => {
  it('offers only sources whose bounded excerpt was actually retained', () => {
    expect(eligibleClaimSources(makeReceipt()).map((s) => s.url)).toEqual(['https://example.com/a'])
    // Consent off: nothing to quote, so nothing can become a claim.
    expect(eligibleClaimSources(makeReceipt(false))).toEqual([])
  })

  it('offers nothing from a redacted receipt', () => {
    expect(eligibleClaimSources(redactResearchReceipt(makeReceipt()))).toEqual([])
  })
})

describe('buildClaimProposals', () => {
  it('creates pending, unverified-through-accept claim proposals with source refs', () => {
    const proposals = buildClaimProposals(makeReceipt(), { note: NOTE, model: 'gpt-4o-mini' })
    expect(proposals).toHaveLength(1)
    const proposal = proposals[0]
    expect(proposal.kind).toBe('claim')
    expect(proposal.status).toBe('pending')
    expect(proposal.noteId).toBe('note-1')
    expect(proposal.noteName).toBe('Knowledge management')
    expect(proposal.provider).toBe('openrouter')
    expect(proposal.model).toBe('gpt-4o-mini')
    expect(proposal.duplicateOf).toBeNull()
    expect(proposal.evidence).toBe('Body of A')
    expect(proposal.statement).toContain('A')
    expect(proposal.sourceRefs).toEqual([{ url: 'https://example.com/a', title: 'A' }])
  })

  it('honours an explicit source selection', () => {
    const receipt = makeReceipt()
    const onlyIds = receipt.sources[0].id
    expect(buildClaimProposals(receipt, { note: NOTE, model: 'm', sourceIds: [] })).toEqual([])
    expect(
      buildClaimProposals(receipt, { note: NOTE, model: 'm', sourceIds: [onlyIds] }),
    ).toHaveLength(1)
  })

  it('bounds statement and evidence to the proposal limits', () => {
    const receipt = makeReceipt()
    const long = { ...receipt, sources: [{ ...receipt.sources[0], excerpt: 'x'.repeat(900), title: 't'.repeat(300) }] }
    const [proposal] = buildClaimProposals(long, { note: NOTE, model: 'm' })
    expect(proposal.statement.length).toBeLessThanOrEqual(MAX_PROPOSAL_TEXT_CHARS)
    expect(proposal.evidence.length).toBeLessThanOrEqual(MAX_EVIDENCE_CHARS)
  })

  it('never runs on a source that was not fetched', () => {
    const receipt = makeReceipt()
    const failed = {
      ...receipt,
      sources: [{ ...receipt.sources[1], excerpt: 'leaked' }],
    }
    expect(buildClaimProposals(failed, { note: NOTE, model: 'm' })).toEqual([])
  })
})

describe('buildDraftNoteProposal', () => {
  it('describes the receipt sources as a pending note proposal', () => {
    const proposal = buildDraftNoteProposal(makeReceipt())
    expect(proposal.kind).toBe('entity')
    expect(proposal.entityType).toBe('note')
    expect(proposal.status).toBe('pending')
    expect(proposal.name).toContain('knowledge studio')
    expect(proposal.description).toContain('https://example.com/a')
    expect(proposal.description.length).toBeLessThanOrEqual(MAX_PROPOSAL_TEXT_CHARS)
  })

  it('never invents a source that the receipt did not record', () => {
    const proposal = buildDraftNoteProposal(redactResearchReceipt(makeReceipt()))
    expect(proposal.description).not.toContain('Body of A')
    expect(proposal.description).toContain('https://example.com/')
  })
})
