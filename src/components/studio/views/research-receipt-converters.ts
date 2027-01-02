/**
 * Conversion of a reviewed research receipt into pending synthesis proposals
 * (#1459, Plan 300; ADR 054).
 *
 * A receipt is evidence, not knowledge. Converting it never writes to the
 * library: it produces `pending` {@link SynthesisProposal} records, which the
 * existing review path accepts (creating a claim with
 * `verification: 'unverified'`, or an entity through `commitEntity`) and which
 * a single Undo reverses.
 *
 * The converters are pure and mechanical — no model call, no network — so
 * "create proposals" cannot invent a statement the receipt does not already
 * hold. Only a source whose bounded excerpt was retained can become a claim;
 * a redacted or not-retained receipt therefore yields no claim proposals at all.
 */

import {
  RESEARCH_RECEIPT_MAX_TITLE_CHARS,
  type ResearchReceipt,
  type ResearchSourceReceipt,
} from '@/lib/ai/research-receipt'
import {
  DEFAULT_EXTRACTION_CONFIDENCE,
  MAX_EVIDENCE_CHARS,
  MAX_PROPOSAL_TEXT_CHARS,
} from '@/lib/synthesis/schema'
import type { ClaimProposal, EntityProposal } from '@/lib/synthesis/types'

/** Longest query fragment used in a draft-note title. */
const DRAFT_NOTE_TITLE_CHARS = 60
/** Longest per-source line in a draft-note description. */
const DRAFT_NOTE_SOURCE_LINE_CHARS = 160
/** Number of sources listed in a draft-note description before it is trimmed. */
const DRAFT_NOTE_MAX_SOURCES = 5

/** The note a receipt's proposals attach to, chosen by the user in the preview. */
export interface ProposalTargetNote {
  id: string
  name: string
}

/** Options shared by the claim conversion. */
export interface ClaimConversionOptions {
  note: ProposalTargetNote
  /** Model identifier recorded as proposal provenance. */
  model: string
  /** Only convert these source ids; omit to convert every eligible source. */
  sourceIds?: string[]
}

/** Truncates text to a bound without inventing content. */
const bound = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text)

/**
 * Sources a claim may be quoted from: fetched successfully AND still holding a
 * retained excerpt. A failed, refused, redacted or consent-withheld source is
 * never a source of evidence.
 */
export const eligibleClaimSources = (receipt: ResearchReceipt): ResearchSourceReceipt[] =>
  receipt.sources.filter(
    (source) => source.status === 'fetched' && source.excerptRetained && source.excerpt !== '',
  )

/** Human label for a source in a generated statement. */
const sourceLabel = (source: ResearchSourceReceipt): string =>
  bound(source.title === '' ? source.url : source.title, RESEARCH_RECEIPT_MAX_TITLE_CHARS)

/**
 * Builds one pending claim proposal per selected eligible source. The statement
 * is the retained excerpt attributed to its source; the excerpt is also the
 * proposal's evidence, so review shows exactly what was quoted.
 */
export const buildClaimProposals = (
  receipt: ResearchReceipt,
  options: ClaimConversionOptions,
): ClaimProposal[] => {
  const selected = new Set(options.sourceIds ?? eligibleClaimSources(receipt).map((s) => s.id))
  return eligibleClaimSources(receipt)
    .filter((source) => selected.has(source.id))
    .map((source) => ({
      kind: 'claim' as const,
      id: crypto.randomUUID(),
      noteId: options.note.id,
      noteName: options.note.name,
      statement: bound(
        `${sourceLabel(source)} reports: ${source.excerpt}`,
        MAX_PROPOSAL_TEXT_CHARS,
      ),
      entityName: null,
      evidence: bound(source.excerpt, MAX_EVIDENCE_CHARS),
      confidence: DEFAULT_EXTRACTION_CONFIDENCE,
      model: options.model,
      provider: receipt.provider,
      createdAt: new Date().toISOString(),
      status: 'pending' as const,
      duplicateOf: null,
      sourceRefs: [{ url: source.url, title: sourceLabel(source) }],
    }))
}

/** One reviewable line describing a source's recorded outcome. */
const describeSource = (source: ResearchSourceReceipt): string =>
  bound(`${source.url} (${source.status})`, DRAFT_NOTE_SOURCE_LINE_CHARS)

/**
 * Builds the pending entity proposal behind "Save as draft note": a note whose
 * description lists the receipt's sources and their exact statuses. Accepting it
 * is a normal, undoable library edit; nothing is written before that.
 */
export const buildDraftNoteProposal = (receipt: ResearchReceipt): EntityProposal => {
  const listed = receipt.sources.slice(0, DRAFT_NOTE_MAX_SOURCES).map(describeSource)
  const omitted = receipt.sources.length - listed.length
  const tail = omitted > 0 ? ` +${omitted} more source(s)` : ''
  return {
    kind: 'entity',
    id: crypto.randomUUID(),
    noteId: receipt.id,
    noteName: 'Research receipt',
    name: bound(`Research: ${receipt.query}`, DRAFT_NOTE_TITLE_CHARS),
    entityType: 'note',
    description: bound(`Sources: ${listed.join('; ')}${tail}`, MAX_PROPOSAL_TEXT_CHARS),
    evidence: bound(receipt.query, MAX_EVIDENCE_CHARS),
    confidence: DEFAULT_EXTRACTION_CONFIDENCE,
    model: 'research-receipt',
    provider: receipt.provider,
    createdAt: new Date().toISOString(),
    status: 'pending',
    duplicateOf: null,
  }
}
