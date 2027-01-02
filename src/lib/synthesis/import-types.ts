/**
 * Shapes of the offline proposal import (#1466).
 *
 * Split from the review logic so the UI, the message catalog and the builder
 * modules share one contract without importing each other's runtime code.
 */
import type { ProposalBatchFailureReason, ProposalBundleSource } from 'dks-core'
import type { Claim, Entity } from '@/lib/studio/types'
import type { SynthesisProposal } from './types'

/** What the import would do with one item. */
export type ImportDisposition = 'add' | 'skip' | 'refuse'

/**
 * Why an item is skipped or refused (or why an added item needs attention).
 * Values are stable codes; the UI maps them to localized sentences.
 */
export type ImportReason =
  | 'already-imported'
  | 'revision-differs'
  | 'absent-source-concept'
  | 'ambiguous-source-concept'
  | 'absent-target-concept'
  | 'ambiguous-target-concept'
  | 'self-link'
  | 'duplicate-link'
  | 'existing-claim'
  | 'existing-entity'
  | 'missing-evidence'
  | 'unknown-entity-type'
  | 'cycle-risk'
  | 'duplicate-item'
  | 'integrity'
  | 'invalid-item'

/** Provenance shown next to one previewed item. */
export interface ProposalItemSourceView {
  bundleId: string
  bundleVersion?: string
  bundleDigest: string
  conceptId?: string
  conceptName?: string
  conceptRevision?: string
}

/** One previewed item and the outcome the reviewer is shown. */
export interface ImportPreviewItem {
  /** Stable key for React and for the reason list. */
  key: string
  kind: 'entity' | 'claim' | 'link' | 'unknown'
  /** Human-readable item label (never rendered as HTML). */
  title: string
  disposition: ImportDisposition
  reasons: ImportReason[]
  /** Where the item came from; the bundle half is always present. */
  source: ProposalItemSourceView
  /** The record "Add to review inbox" would store; null for skipped/refused. */
  proposal: SynthesisProposal | null
}

/** A readable preview of one batch file. */
export interface ImportPreview {
  ok: true
  batchId: string
  createdAt: string
  source: ProposalBundleSource
  items: ImportPreviewItem[]
  addCount: number
  skipCount: number
  refuseCount: number
}

/** Why a file could not be previewed at all. */
export type ImportFailureReason = 'too-large' | 'not-json' | ProposalBatchFailureReason

/** A file that cannot be reviewed at all; nothing is stored. */
export interface ImportFailure {
  ok: false
  reason: ImportFailureReason
  message: string
}

/** Everything the preview needs from the store; nothing is mutated. */
export interface ImportContext {
  entities: Entity[]
  claims: Claim[]
  proposals: SynthesisProposal[]
}

/** Outcome of reviewing one item, before it becomes a preview row. */
export interface ItemOutcome {
  disposition: ImportDisposition
  reasons: ImportReason[]
  proposal: SynthesisProposal | null
}

/** Batch identity plus bundle provenance passed to the reviewers. */
export interface ImportOrigin {
  batchId: string
  bundle: ProposalBundleSource
}
