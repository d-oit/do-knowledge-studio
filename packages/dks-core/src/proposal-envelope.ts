/**
 * Portable proposal-batch envelope shared by the producer (`dks-mcp`) and the
 * consumer (Studio's offline review inbox), #1466.
 *
 * One local JSON file carries at most {@link MAX_PROPOSAL_BATCH_ITEMS}
 * proposals produced against ONE exported bundle. The envelope records the
 * bundle identity/digest and, per item, the source concept revision, so a
 * reviewer can see what the proposal was made against. Nothing here mutates a
 * corpus: an item is a request for review, and `requiresReview: true` is
 * enforced by the schema rather than promised in prose.
 *
 * Identity is content-addressed with {@link stableDigest}: a synchronous
 * FNV-1a pair, identical in Node and the browser, with no crypto API. It is a
 * dedupe/integrity key, NOT a security hash — imported text is still untrusted
 * data and is validated by the consumer before it reaches the inbox.
 */
import { z } from 'zod'
import { stableDigest, canonicalJson } from './stable-digest.js'
import type { BundleConcept } from './types.js'

export { stableDigest } from './stable-digest.js'

/** Document discriminator carried by every batch (never a foreign file). */
export const PROPOSAL_BATCH_FORMAT = 'dks.proposal-batch' as const
/** Envelope version this core understands; a foreign value is refused. */
export const PROPOSAL_BATCH_SCHEMA_VERSION = '1' as const
/** Every envelope version the schema above can read. */
export const SUPPORTED_PROPOSAL_BATCH_SCHEMA_VERSIONS = [PROPOSAL_BATCH_SCHEMA_VERSION] as const
/** Most proposals one reviewed batch may carry. */
export const MAX_PROPOSAL_BATCH_ITEMS = 50
/** Largest batch file accepted before parsing (bytes of JSON text). */
export const MAX_PROPOSAL_BATCH_CHARS = 1_048_576
/** Longest claim statement accepted in a proposal. */
export const MAX_PROPOSAL_STATEMENT_CHARS = 2_000
/** Longest proposed entity name accepted. */
export const MAX_PROPOSAL_NAME_CHARS = 200
/** Longest proposed description accepted. */
export const MAX_PROPOSAL_DESCRIPTION_CHARS = 2_000
/** Longest proposed entity body accepted. */
export const MAX_PROPOSAL_CONTENT_CHARS = 50_000
/** Longest single tag accepted on a proposed entity. */
export const MAX_PROPOSAL_TAG_CHARS = 80
/** Most tags accepted on a proposed entity. */
export const MAX_PROPOSAL_TAGS = 50
/** Longest relation label accepted on a proposed link. */
export const MAX_PROPOSAL_RELATION_CHARS = 80
/** Longest concept/bundle reference accepted. */
export const MAX_PROPOSAL_REF_CHARS = 500
/** Longest digest string (`bundle-…`, `fnv1a-…`, `proposal-…`). */
export const MAX_DIGEST_CHARS = 80
/** Longest item/provenance text accepted. */
export const MAX_PROPOSAL_EVIDENCE_CHARS = 400
/** Longest provider or model identifier accepted. */
export const MAX_PROVENANCE_CHARS = 120
/** Longest entity type identifier accepted (mirrors the studio custom type cap). */
export const MAX_PROPOSAL_TYPE_CHARS = 64

/** Bundle identity a batch was produced against. */
export const ProposalBundleSourceSchema = z.object({
  /** Content-addressed bundle id (`bundle-…`), stable across reloads. */
  bundleId: z.string().min(1).max(MAX_DIGEST_CHARS),
  /** Declared OKF version, when the producer knows it. */
  bundleVersion: z.string().min(1).max(40).optional(),
  /** Digest over every served concept, so a re-export is detectable. */
  bundleDigest: z.string().min(1).max(MAX_DIGEST_CHARS),
  /** How many concepts the served bundle held. */
  conceptCount: z.number().int().nonnegative().optional(),
})

/** Source concept a proposal was anchored to. */
export const ProposalConceptSourceSchema = z.object({
  conceptId: z.string().min(1).max(MAX_PROPOSAL_REF_CHARS),
  conceptName: z.string().min(1).max(MAX_PROPOSAL_NAME_CHARS * 2),
  /** Revision of the concept at proposal time (`rev-…`), when known. */
  conceptRevision: z.string().min(1).max(MAX_DIGEST_CHARS).optional(),
})

/** A proposal to create an entity. */
export const EntityProposalPayloadSchema = z.object({
  kind: z.literal('entity'),
  name: z.string().min(1).max(MAX_PROPOSAL_NAME_CHARS),
  entityType: z.string().min(1).max(MAX_PROPOSAL_TYPE_CHARS).optional(),
  description: z.string().max(MAX_PROPOSAL_DESCRIPTION_CHARS).optional(),
  content: z.string().max(MAX_PROPOSAL_CONTENT_CHARS).optional(),
  tags: z.array(z.string().min(1).max(MAX_PROPOSAL_TAG_CHARS)).max(MAX_PROPOSAL_TAGS).optional(),
})

/**
 * A proposal to add a claim. Verification is deliberately absent: an imported
 * statement is unverified by definition, whatever the producer labelled it.
 */
export const ClaimProposalPayloadSchema = z.object({
  kind: z.literal('claim'),
  statement: z.string().min(1).max(MAX_PROPOSAL_STATEMENT_CHARS),
  confidence: z.number().min(0).max(1).optional(),
  source: z.string().min(1).max(MAX_PROPOSAL_REF_CHARS).optional(),
})

/** A proposal to add a typed graph link between two concepts. */
export const LinkProposalPayloadSchema = z.object({
  kind: z.literal('link'),
  sourceConceptId: z.string().min(1).max(MAX_PROPOSAL_REF_CHARS),
  targetConceptId: z.string().min(1).max(MAX_PROPOSAL_REF_CHARS),
  /** Target concept name, so a consumer can resolve by name when ids differ. */
  targetConceptName: z.string().min(1).max(MAX_PROPOSAL_NAME_CHARS).optional(),
  relation: z.string().min(1).max(MAX_PROPOSAL_RELATION_CHARS),
})

/** Any validated proposal payload. */
export const ProposalPayloadSchema = z.discriminatedUnion('kind', [
  EntityProposalPayloadSchema,
  ClaimProposalPayloadSchema,
  LinkProposalPayloadSchema,
])

/** One validated proposal inside a batch. */
export const ProposalItemSchema = z.object({
  /** Content-addressed id (`proposal-…`); recomputed and checked on import. */
  id: z.string().min(1).max(MAX_DIGEST_CHARS),
  proposedAt: z.string().min(1).max(40),
  /** Review is mandatory; an envelope asserting otherwise is invalid. */
  requiresReview: z.literal(true),
  provider: z.string().min(1).max(MAX_PROVENANCE_CHARS).optional(),
  model: z.string().min(1).max(MAX_PROVENANCE_CHARS).optional(),
  evidence: z.string().max(MAX_PROPOSAL_EVIDENCE_CHARS).optional(),
  /** Absent for a new-entity proposal: it is anchored to the bundle only. */
  source: ProposalConceptSourceSchema.optional(),
  payload: ProposalPayloadSchema,
})

/** Batch fields other than the proposal list. */
export const ProposalBatchEnvelopeSchema = z.object({
  format: z.literal(PROPOSAL_BATCH_FORMAT),
  schemaVersion: z.string().min(1).max(16),
  batchId: z.string().min(1).max(MAX_DIGEST_CHARS),
  createdAt: z.string().min(1).max(40),
  requiresReview: z.literal(true),
  source: ProposalBundleSourceSchema,
})

/** A complete batch as it is stored in one local JSON file. */
export const ProposalBatchSchema = ProposalBatchEnvelopeSchema.extend({
  proposals: z.array(ProposalItemSchema).min(1).max(MAX_PROPOSAL_BATCH_ITEMS),
})

/** Bundle identity recorded by a batch. */
export type ProposalBundleSource = z.infer<typeof ProposalBundleSourceSchema>
/** Source concept a proposal was anchored to. */
export type ProposalConceptSource = z.infer<typeof ProposalConceptSourceSchema>
/** Any validated proposal payload. */
export type ProposalPayload = z.infer<typeof ProposalPayloadSchema>
/** One validated proposal inside a batch. */
export type ProposalItem = z.infer<typeof ProposalItemSchema>
/** The batch fields other than the proposal list. */
export type ProposalBatchEnvelope = z.infer<typeof ProposalBatchEnvelopeSchema>
/** A complete validated batch. */
export type ProposalBatch = z.infer<typeof ProposalBatchSchema>

/** Why a document could not be read as a proposal batch. */
export type ProposalBatchFailureReason =
  | 'not-object'
  | 'wrong-format'
  | 'unsupported-version'
  | 'too-many-items'
  | 'schema'

/** An item that failed {@link ProposalItemSchema}, reported instead of dropped. */
export interface ProposalItemFailure {
  index: number
  message: string
}

/** Result of reading an untrusted document as a proposal batch. */
export type ProposalBatchParseResult =
  | {
      ok: true
      batch: ProposalBatch
      /** Valid items, in file order (also present on `batch.proposals`). */
      items: ProposalItem[]
      /** Items that failed the item schema; the consumer shows them refused. */
      invalidItems: ProposalItemFailure[]
    }
  | { ok: false; reason: ProposalBatchFailureReason; message: string }

/** Joins Zod issues into one diagnosable, non-secret message. */
const issuesMessage = (error: z.ZodError): string =>
  error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')

/**
 * Reads an untrusted value as a proposal batch.
 *
 * Version is checked BEFORE items so an envelope from a newer producer is
 * reported as unsupported rather than silently mis-read. Invalid items do not
 * sink the whole file: they come back in `invalidItems` for an explicit
 * refusal in the preview, while valid siblings remain reviewable.
 * @param input - Parsed JSON of unknown shape.
 * @returns The envelope, its valid items, and any item failures.
 */
export const parseProposalBatch = (input: unknown): ProposalBatchParseResult => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, reason: 'not-object', message: 'Not a single JSON object.' }
  }
  const record = input as Record<string, unknown>
  if (record.format !== PROPOSAL_BATCH_FORMAT) {
    return {
      ok: false,
      reason: 'wrong-format',
      message: `Not a dks proposal batch (expected format "${PROPOSAL_BATCH_FORMAT}").`,
    }
  }
  const version = record.schemaVersion
  if (
    typeof version !== 'string' ||
    !(SUPPORTED_PROPOSAL_BATCH_SCHEMA_VERSIONS as readonly string[]).includes(version)
  ) {
    return {
      ok: false,
      reason: 'unsupported-version',
      message: `Unsupported proposal batch version "${String(version)}"; this build reads ${SUPPORTED_PROPOSAL_BATCH_SCHEMA_VERSIONS.join(', ')}.`,
    }
  }
  const proposals = record.proposals
  if (!Array.isArray(proposals) || proposals.length === 0) {
    return { ok: false, reason: 'schema', message: 'proposals: at least one proposal is required.' }
  }
  if (proposals.length > MAX_PROPOSAL_BATCH_ITEMS) {
    return {
      ok: false,
      reason: 'too-many-items',
      message: `proposals: ${proposals.length} items exceeds the ${MAX_PROPOSAL_BATCH_ITEMS}-item limit.`,
    }
  }
  const envelope = ProposalBatchEnvelopeSchema.safeParse(record)
  if (!envelope.success) {
    return { ok: false, reason: 'schema', message: issuesMessage(envelope.error) }
  }
  const items: ProposalItem[] = []
  const invalidItems: ProposalItemFailure[] = []
  proposals.forEach((candidate, index) => {
    const parsed = ProposalItemSchema.safeParse(candidate)
    if (parsed.success) items.push(parsed.data)
    else invalidItems.push({ index, message: issuesMessage(parsed.error) })
  })
  return {
    ok: true,
    batch: { ...envelope.data, proposals: items },
    items,
    invalidItems,
  }
}

/**
 * Content-addressed id for one proposal.
 *
 * The id covers the proposal's own content only — never the bundle digest —
 * so re-importing the same proposal after an unrelated bundle re-export stays
 * idempotent instead of minting a twin. Provenance differences are reported
 * by the consumer, which compares the stored batch.
 * @param item - Item content (payload plus optional evidence/source).
 * @returns `proposal-<16 hex>`.
 */
export const computeProposalItemId = (
  item: Pick<ProposalItem, 'payload'> & Partial<Pick<ProposalItem, 'evidence' | 'source'>>,
): string =>
  `proposal-${stableDigest(
    canonicalJson({
      payload: item.payload,
      evidence: item.evidence ?? '',
      conceptId: item.source?.conceptId ?? '',
    }),
  )}`

/** Digest over every served concept (sorted by id, so order never matters). */
export const computeBundleDigest = (concepts: readonly BundleConcept[]): string =>
  stableDigest(
    [...concepts]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((concept) =>
        [
          concept.id,
          concept.name,
          concept.type,
          concept.content,
          concept.claims.map((claim) => claim.statement).join('\u001f'),
          concept.relatedIds.join('\u001f'),
        ].join('\u0000'),
      )
      .join('\u0001'),
  )

/** Revision of one concept's served content (`rev-<digest>`). */
export const computeConceptRevision = (concept: BundleConcept): string =>
  `rev-${stableDigest(
    canonicalJson({
      id: concept.id,
      name: concept.name,
      type: concept.type,
      description: concept.description,
      content: concept.content,
      tags: concept.tags,
      claims: concept.claims,
      relatedIds: concept.relatedIds,
    }),
  )}`

/**
 * Bundle provenance for a batch.
 * @param concepts - Every concept the producer serves.
 * @param bundleVersion - Declared OKF version, when known.
 * @returns Identity, digest, and concept count.
 */
export const buildBundleSource = (
  concepts: readonly BundleConcept[],
  bundleVersion?: string,
): ProposalBundleSource => {
  const bundleDigest = computeBundleDigest(concepts)
  return {
    bundleId: `bundle-${bundleDigest.slice(0, 12)}`,
    ...(bundleVersion === undefined ? {} : { bundleVersion }),
    bundleDigest,
    conceptCount: concepts.length,
  }
}

/** Input for {@link buildProposalItem}. */
export interface ProposalItemDraft {
  proposedAt: string
  payload: ProposalPayload
  source?: ProposalConceptSource
  evidence?: string
  provider?: string
  model?: string
}

/**
 * Builds one review-required item with its content-addressed id.
 * @param draft - Payload plus any known provenance.
 * @returns The item, ready to place in a batch.
 */
export const buildProposalItem = (draft: ProposalItemDraft): ProposalItem => {
  const base = {
    proposedAt: draft.proposedAt,
    requiresReview: true as const,
    payload: draft.payload,
    ...(draft.source === undefined ? {} : { source: draft.source }),
    ...(draft.evidence === undefined ? {} : { evidence: draft.evidence }),
    ...(draft.provider === undefined ? {} : { provider: draft.provider }),
    ...(draft.model === undefined ? {} : { model: draft.model }),
  }
  return { id: computeProposalItemId(base), ...base }
}

/** Input for {@link buildProposalBatch}. */
export interface ProposalBatchDraft {
  source: ProposalBundleSource
  items: ProposalItem[]
  createdAt: string
}

/**
 * Builds a batch envelope around already-built items.
 * @param draft - Bundle provenance, items and creation time.
 * @returns The batch with a content-addressed batch id.
 */
export const buildProposalBatch = (draft: ProposalBatchDraft): ProposalBatch => ({
  format: PROPOSAL_BATCH_FORMAT,
  schemaVersion: PROPOSAL_BATCH_SCHEMA_VERSION,
  batchId: `batch-${stableDigest(
    canonicalJson({ source: draft.source, items: draft.items.map((item) => item.id) }),
  )}`,
  createdAt: draft.createdAt,
  requiresReview: true,
  source: draft.source,
  proposals: draft.items,
})

/** A directed link edge used for cycle detection. */
export interface LinkEdge {
  sourceId: string
  targetId: string
}

/**
 * Whether adding `sourceId → targetId` closes a directed loop in `edges`.
 *
 * Self-links are the caller's refusal (they are never a valid graph change),
 * so this answers only the transitive question: does `targetId` already reach
 * `sourceId`? The preview reports a `true` answer as review-required instead of
 * refusing it, because a deliberate reversal can still be a real edit.
 * @param edges - Existing directed links.
 * @param sourceId - Proposed link source.
 * @param targetId - Proposed link target.
 * @returns True when the new edge would close a directed cycle.
 */
export const wouldCloseLinkCycle = (
  edges: readonly LinkEdge[],
  sourceId: string,
  targetId: string,
): boolean => {
  if (sourceId === targetId) return false
  const seen = new Set<string>()
  const stack = [targetId]
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    const list = outgoing.get(edge.sourceId)
    if (list === undefined) outgoing.set(edge.sourceId, [edge.targetId])
    else list.push(edge.targetId)
  }
  while (stack.length > 0) {
    const current = stack.pop() as string
    if (current === sourceId) return true
    if (seen.has(current)) continue
    seen.add(current)
    for (const next of outgoing.get(current) ?? []) stack.push(next)
  }
  return false
}
