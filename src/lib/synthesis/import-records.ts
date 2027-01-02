/**
 * Per-kind review of one imported proposal (#1466).
 *
 * Each reviewer answers what the preview should do with a validated item: add
 * it (with any review notices), skip it because nothing would change, or
 * refuse it. Reviewers are pure: the corpus is read, never written, and the
 * only output is a proposal record for the inbox.
 */
import { wouldCloseLinkCycle, type ProposalItem, type ProposalBundleSource } from 'dks-core'
import type { AnyEntityType, Claim, Entity } from '@/lib/studio/types'
import type { ProposalOrigin, SynthesisProposal } from './types'
import type { ImportContext, ImportOrigin, ImportReason, ItemOutcome } from './import-types'

/** Provider id recorded for proposals that arrived from an MCP batch. */
const IMPORT_PROVIDER = 'mcp'
/** Model label used when the batch records none (never invented). */
const IMPORT_MODEL_FALLBACK = 'dks-mcp'
/** Confidence recorded when the producer reports none: no claim of certainty. */
const IMPORT_DEFAULT_CONFIDENCE = 0
/** Built-in entity types; anything else needs the reviewer's attention. */
const BUILT_IN_ENTITY_TYPES: readonly string[] = ['note', 'concept', 'person', 'project']
/** Entity type used when a proposal names none. */
const DEFAULT_IMPORT_ENTITY_TYPE: AnyEntityType = 'concept'

/** Resolution of a concept reference to a local entity. */
type Resolved = { ok: true; entity: Entity } | { ok: false; reason: ImportReason }

/** Source/target reason pair for one resolution site. */
export interface ReasonPair {
  absent: ImportReason
  ambiguous: ImportReason
}

/**
 * Resolves a bundle concept to the local entity it names.
 *
 * The bundle concept id is tried as a local id first (the OKF import keeps ids
 * when it can), then an exact case-insensitive name. An ambiguous name is a
 * refusal, never a guess: silently picking one of two entities would anchor a
 * claim to the wrong record.
 * @param source - Concept reference from the envelope, when present.
 * @param entities - Local entities.
 * @param reasons - Reason codes for the absent and ambiguous cases.
 * @returns The matching entity or the reason it could not be resolved.
 */
export const resolveConcept = (
  source: { conceptId: string; conceptName: string } | undefined,
  entities: Entity[],
  reasons: ReasonPair,
): Resolved => {
  if (source === undefined) return { ok: false, reason: reasons.absent }
  const byId = entities.find((entity) => entity.id === source.conceptId)
  if (byId !== undefined) return { ok: true, entity: byId }
  const wanted = source.conceptName.trim().toLowerCase()
  const byName = entities.filter((entity) => entity.name.trim().toLowerCase() === wanted)
  const first = byName[0]
  if (byName.length > 1 || first === undefined) {
    return { ok: false, reason: byName.length > 1 ? reasons.ambiguous : reasons.absent }
  }
  return { ok: true, entity: first }
}

/** Import provenance for a stored proposal. */
const toOrigin = (
  item: ProposalItem,
  batchId: string,
  bundle: ProposalBundleSource,
): ProposalOrigin => ({
  batchId,
  bundleId: bundle.bundleId,
  ...(bundle.bundleVersion === undefined ? {} : { bundleVersion: bundle.bundleVersion }),
  bundleDigest: bundle.bundleDigest,
  ...(item.source === undefined
    ? {}
    : {
        conceptId: item.source.conceptId,
        conceptName: item.source.conceptName,
        ...(item.source.conceptRevision === undefined
          ? {}
          : { conceptRevision: item.source.conceptRevision }),
      }),
})

/** Common stored-proposal fields shared by every imported kind. */
const baseProposal = (item: ProposalItem, origin: ImportOrigin) => ({
  id: item.id,
  evidence: item.evidence ?? '',
  confidence:
    'confidence' in item.payload
      ? (item.payload.confidence ?? IMPORT_DEFAULT_CONFIDENCE)
      : IMPORT_DEFAULT_CONFIDENCE,
  model: item.model ?? IMPORT_MODEL_FALLBACK,
  provider: item.provider ?? IMPORT_PROVIDER,
  createdAt: item.proposedAt,
  status: 'pending' as const,
  duplicateOf: null,
  origin: toOrigin(item, origin.batchId, origin.bundle),
})

/** Whether the entity already carries this exact claim statement. */
const hasStatement = (claims: Claim[], entityId: string, statement: string): boolean =>
  claims.some(
    (claim) =>
      claim.entityId === entityId &&
      claim.statement.trim().toLowerCase() === statement.trim().toLowerCase(),
  )

/** Directed link edges of the local corpus, for cycle detection. */
const linkEdges = (entities: Entity[]) =>
  entities.flatMap((entity) =>
    entity.links.map((link) => ({ sourceId: entity.id, targetId: link.targetId })),
  )

/** Builds the entity proposal record for an imported item. */
const entityProposal = (
  item: ProposalItem & { payload: { kind: 'entity' } },
  origin: ImportOrigin,
): SynthesisProposal => ({
  kind: 'entity',
  ...baseProposal(item, origin),
  // A new-entity proposal is anchored to the batch, never to whichever note
  // happens to be open in the editor. Both fields are data (ids), so no
  // presentation copy is stored in the corpus.
  noteId: origin.batchId,
  noteName: origin.bundle.bundleId,
  name: item.payload.name,
  entityType: item.payload.entityType ?? DEFAULT_IMPORT_ENTITY_TYPE,
  description: item.payload.description ?? '',
})

/** Builds the claim proposal record for an imported item. */
const claimProposal = (
  item: ProposalItem & { payload: { kind: 'claim' } },
  entity: Entity,
  origin: ImportOrigin,
): SynthesisProposal => ({
  kind: 'claim',
  ...baseProposal(item, origin),
  noteId: entity.id,
  noteName: entity.name,
  statement: item.payload.statement,
  entityName: item.source?.conceptName ?? entity.name,
})

/** Builds the link proposal record for an imported item. */
const linkProposal = (
  item: ProposalItem & { payload: { kind: 'link' } },
  source: Entity,
  target: Entity,
  origin: ImportOrigin,
): SynthesisProposal => ({
  kind: 'link',
  ...baseProposal(item, origin),
  noteId: source.id,
  noteName: source.name,
  targetEntityId: target.id,
  targetName: target.name,
  relation: item.payload.relation,
})

/**
 * De-duplicates reason codes.
 *
 * A skip for an already-imported item collects `already-imported` twice (once
 * from the idempotency check, once from the skip itself); a repeated code is
 * one sentence in the preview, never two.
 */
const uniqueReasons = (reasons: ImportReason[]): ImportReason[] => [...new Set(reasons)]

/** Refuses an item, carrying the reasons already collected. */
const refuse = (reasons: ImportReason[], reason: ImportReason): ItemOutcome => ({
  disposition: 'refuse',
  reasons: uniqueReasons([...reasons, reason]),
  proposal: null,
})

/** Marks an item as already present, carrying the reasons already collected. */
const skip = (reasons: ImportReason[], reason: ImportReason): ItemOutcome => ({
  disposition: 'skip',
  reasons: uniqueReasons([...reasons, reason]),
  proposal: null,
})

/**
 * Reviews one claim proposal against the local corpus.
 * @param item - Validated claim item.
 * @param context - Local entities/claims (never mutated).
 * @param origin - Batch identity and bundle provenance.
 * @returns The disposition, reasons and (for `add`) the record to store.
 */
export const reviewClaim = (
  item: ProposalItem & { payload: { kind: 'claim' } },
  context: ImportContext,
  origin: ImportOrigin,
): ItemOutcome => {
  const resolved = resolveConcept(item.source, context.entities, {
    absent: 'absent-source-concept',
    ambiguous: 'ambiguous-source-concept',
  })
  if (!resolved.ok) return refuse([], resolved.reason)
  const reasons: ImportReason[] = []
  if ((item.evidence ?? '') === '') reasons.push('missing-evidence')
  if (hasStatement(context.claims, resolved.entity.id, item.payload.statement)) {
    reasons.push('existing-claim')
  }
  return {
    disposition: 'add',
    reasons,
    proposal: claimProposal(item, resolved.entity, origin),
  }
}

/**
 * Reviews one entity proposal. A new entity needs no source concept, so an
 * existing name or an unknown type is a review notice, not a refusal.
 * @param item - Validated entity item.
 * @param context - Local entities (never mutated).
 * @param origin - Batch identity and bundle provenance.
 * @returns The disposition, reasons and record to store.
 */
export const reviewEntity = (
  item: ProposalItem & { payload: { kind: 'entity' } },
  context: ImportContext,
  origin: ImportOrigin,
): ItemOutcome => {
  const reasons: ImportReason[] = []
  const wanted = item.payload.name.trim().toLowerCase()
  if (context.entities.some((entity) => entity.name.trim().toLowerCase() === wanted)) {
    reasons.push('existing-entity')
  }
  const type = item.payload.entityType
  if (type !== undefined && !BUILT_IN_ENTITY_TYPES.includes(type)) {
    reasons.push('unknown-entity-type')
  }
  return {
    disposition: 'add',
    reasons,
    proposal: entityProposal(item, origin),
  }
}

/**
 * Reviews one link proposal: both endpoints must exist locally, the link must
 * not be a self link, must not already exist, and a directed cycle is a review
 * notice rather than a silent write.
 * @param item - Validated link item.
 * @param context - Local entities (never mutated).
 * @param origin - Batch identity and bundle provenance.
 * @returns The disposition, reasons and record to store.
 */
export const reviewLink = (
  item: ProposalItem & { payload: { kind: 'link' } },
  context: ImportContext,
  origin: ImportOrigin,
): ItemOutcome => {
  const source = resolveConcept(
    { conceptId: item.payload.sourceConceptId, conceptName: item.source?.conceptName ?? '' },
    context.entities,
    { absent: 'absent-source-concept', ambiguous: 'ambiguous-source-concept' },
  )
  if (!source.ok) return refuse([], source.reason)
  const target = resolveConcept(
    {
      conceptId: item.payload.targetConceptId,
      conceptName: item.payload.targetConceptName ?? item.payload.targetConceptId,
    },
    context.entities,
    { absent: 'absent-target-concept', ambiguous: 'ambiguous-target-concept' },
  )
  if (!target.ok) return refuse([], target.reason)
  if (source.entity.id === target.entity.id) return refuse([], 'self-link')
  const duplicate = source.entity.links.some(
    (link) => link.targetId === target.entity.id && link.relation === item.payload.relation,
  )
  if (duplicate) return skip([], 'duplicate-link')
  const reasons: ImportReason[] = []
  if (wouldCloseLinkCycle(linkEdges(context.entities), source.entity.id, target.entity.id)) {
    reasons.push('cycle-risk')
  }
  return {
    disposition: 'add',
    reasons,
    proposal: linkProposal(item, source.entity, target.entity, origin),
  }
}

/** Human label of a validated item. */
export const itemTitle = (item: ProposalItem): string => {
  switch (item.payload.kind) {
    case 'entity':
      return item.payload.name
    case 'claim':
      return item.payload.statement
    case 'link':
      return `${item.payload.sourceConceptId} → ${item.payload.targetConceptId} (${item.payload.relation})`
  }
}

/** True when two imports describe the same revision of the same source. */
export const sameRevision = (previous: ProposalOrigin, next: ProposalOrigin): boolean =>
  previous.bundleDigest === next.bundleDigest &&
  previous.conceptRevision === next.conceptRevision &&
  previous.bundleVersion === next.bundleVersion

/**
 * Reviews one valid item, including its idempotency against the inbox.
 * @param item - Validated item.
 * @param context - Local corpus and inbox.
 * @param origin - Batch identity and bundle provenance.
 * @returns The disposition, reasons and record to store.
 */
export const reviewItem = (
  item: ProposalItem,
  context: ImportContext,
  origin: ImportOrigin,
): ItemOutcome => {
  const existing = context.proposals.find((proposal) => proposal.id === item.id)
  if (existing !== undefined) {
    const reasons: ImportReason[] = ['already-imported']
    const previous = existing.origin
    if (previous !== undefined && !sameRevision(previous, toOrigin(item, origin.batchId, origin.bundle))) {
      reasons.push('revision-differs')
    }
    // A re-import never replaces the stored record, so Accept/Reject stands.
    return skip(reasons, 'already-imported')
  }
  const { payload } = item
  switch (payload.kind) {
    case 'entity':
      return reviewEntity({ ...item, payload }, context, origin)
    case 'claim':
      return reviewClaim({ ...item, payload }, context, origin)
    case 'link':
      return reviewLink({ ...item, payload }, context, origin)
  }
}
