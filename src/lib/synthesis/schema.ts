/**
 * Validation for model output and for persisted proposals (#1057).
 *
 * Two layers, deliberately separate:
 *
 * - {@link RawExtractionSchema} validates the model's JSON shape and repairs
 *   the parts that are safe to repair (an unknown entity type becomes a
 *   concept, a confidence outside 0..1 is clamped).
 * - {@link SynthesisProposalSchema} validates what is stored for review, so a
 *   hand-edited or migrated envelope cannot introduce a proposal the inbox
 *   would not render.
 */
import { z } from 'zod'

/**
 * Entity type accepted on a proposal. Declared here rather than imported from
 * `studio/schema` on purpose: that module imports this one for the envelope
 * schema, and a shared import would close a cycle.
 */
const BuiltInEntityTypeSchema = z.enum(['note', 'concept', 'person', 'project'])
/** Plugin-registered type ids, bounded the same way the studio schema bounds them. */
const CustomProposalEntityTypeSchema = z.string().min(1).max(64)

/** Longest note excerpt sent to a provider; longer notes are trimmed. */
export const MAX_EXTRACTION_INPUT_CHARS = 12_000
/** Most entities one extraction may propose. */
export const MAX_PROPOSED_ENTITIES = 12
/** Most claims one extraction may propose. */
export const MAX_PROPOSED_CLAIMS = 24
/** Longest proposed name, statement or description. */
export const MAX_PROPOSAL_TEXT_CHARS = 400
/** Longest quoted evidence span kept with a proposal. */
export const MAX_EVIDENCE_CHARS = 400
/** Largest raw model response accepted for parsing. */
export const MAX_EXTRACTION_RESPONSE_CHARS = 64_000
/** Longest `ai:<model>` provenance string written to a claim. */
export const MAX_PROVENANCE_CHARS = 120
/** Default confidence when the model does not report one. */
export const DEFAULT_EXTRACTION_CONFIDENCE = 0.5
/** Longest bundle/batch/concept reference kept in import provenance. */
const MAX_ORIGIN_REF_CHARS = 500
/** Longest bundle or batch id kept in import provenance. */
const MAX_ORIGIN_ID_CHARS = MAX_PROVENANCE_CHARS * 2
/** Longest declared OKF version kept in import provenance. */
const MAX_BUNDLE_VERSION_CHARS = 40
/** Longest content digest kept in import provenance. */
const MAX_ORIGIN_DIGEST_CHARS = 80
/** Longest relation label accepted on a link proposal. */
const MAX_LINK_RELATION_CHARS = 80

/** Entity type a proposal falls back to when the model names an unknown one. */
export const FALLBACK_ENTITY_TYPE = 'concept' as const

/** Provider-agnostic entity draft; every field is read leniently. */
const RawEntitySchema = z.object({
  name: z.string(),
  type: z.string().optional(),
  description: z.string().optional(),
  evidence: z.string().optional(),
})

/** Provider-agnostic claim draft; every field is read leniently. */
const RawClaimSchema = z.object({
  statement: z.string(),
  entity: z.string().optional(),
  confidence: z.number().optional(),
  evidence: z.string().optional(),
})

/** The JSON object a provider is asked to return. */
export const RawExtractionSchema = z.object({
  entities: z.array(RawEntitySchema).default([]),
  claims: z.array(RawClaimSchema).default([]),
})

/**
 * Provenance recorded on imported proposals (#1466).
 *
 * Optional on extraction proposals: an envelope written before the import
 * action existed has no origin and still validates, so no migration is needed.
 */
export const ProposalOriginSchema = z.object({
  batchId: z.string().min(1).max(MAX_PROVENANCE_CHARS),
  bundleId: z.string().min(1).max(MAX_ORIGIN_ID_CHARS),
  bundleVersion: z.string().min(1).max(MAX_BUNDLE_VERSION_CHARS).optional(),
  bundleDigest: z.string().min(1).max(MAX_ORIGIN_DIGEST_CHARS),
  conceptId: z.string().min(1).max(MAX_ORIGIN_REF_CHARS).optional(),
  conceptName: z.string().min(1).max(MAX_PROPOSAL_TEXT_CHARS * 2).optional(),
  conceptRevision: z.string().min(1).max(MAX_ORIGIN_DIGEST_CHARS).optional(),
})

/** A stored entity proposal. */
export const EntityProposalSchema = z.object({
  kind: z.literal('entity'),
  id: z.string().min(1),
  noteId: z.string().min(1),
  noteName: z.string(),
  name: z.string().min(1).max(MAX_PROPOSAL_TEXT_CHARS),
  entityType: z.union([BuiltInEntityTypeSchema, CustomProposalEntityTypeSchema]),
  description: z.string().max(MAX_PROPOSAL_TEXT_CHARS),
  evidence: z.string().max(MAX_EVIDENCE_CHARS),
  confidence: z.number().min(0).max(1),
  model: z.string().min(1).max(MAX_PROVENANCE_CHARS),
  provider: z.string().min(1),
  createdAt: z.string(),
  status: z.enum(['pending', 'accepted', 'rejected']),
  duplicateOf: z.string().nullable(),
  /** Import provenance (#1466); absent on extracted proposals. */
  origin: ProposalOriginSchema.optional(),
})

/** A stored claim proposal. */
export const ClaimProposalSchema = z.object({
  kind: z.literal('claim'),
  id: z.string().min(1),
  noteId: z.string().min(1),
  noteName: z.string(),
  statement: z.string().min(1).max(MAX_PROPOSAL_TEXT_CHARS),
  entityName: z.string().max(MAX_PROPOSAL_TEXT_CHARS).nullable(),
  evidence: z.string().max(MAX_EVIDENCE_CHARS),
  confidence: z.number().min(0).max(1),
  model: z.string().min(1).max(MAX_PROVENANCE_CHARS),
  provider: z.string().min(1),
  createdAt: z.string(),
  status: z.enum(['pending', 'accepted', 'rejected']),
  duplicateOf: z.string().nullable(),
  /** Import provenance (#1466); absent on extracted proposals. */
  origin: ProposalOriginSchema.optional(),
})

/**
 * A stored link proposal (#1466).
 *
 * Import-only, so `origin` is required: a link proposal without provenance
 * cannot be traced to what was reviewed.
 */
export const LinkProposalSchema = z.object({
  kind: z.literal('link'),
  id: z.string().min(1),
  noteId: z.string().min(1),
  noteName: z.string(),
  targetEntityId: z.string().min(1),
  targetName: z.string().max(MAX_PROPOSAL_TEXT_CHARS * 2),
  relation: z.string().min(1).max(MAX_LINK_RELATION_CHARS),
  evidence: z.string().max(MAX_EVIDENCE_CHARS),
  confidence: z.number().min(0).max(1),
  model: z.string().min(1).max(MAX_PROVENANCE_CHARS),
  provider: z.string().min(1),
  createdAt: z.string(),
  status: z.enum(['pending', 'accepted', 'rejected']),
  duplicateOf: z.string().nullable(),
  origin: ProposalOriginSchema,
})

/** A stored proposal of any kind. */
export const SynthesisProposalSchema = z.discriminatedUnion('kind', [
  EntityProposalSchema,
  ClaimProposalSchema,
  LinkProposalSchema,
])

/** Type of a validated entity proposal. */
export type ValidatedEntityProposal = z.infer<typeof EntityProposalSchema>
/** Type of a validated claim proposal. */
export type ValidatedClaimProposal = z.infer<typeof ClaimProposalSchema>
/** Type of a validated link proposal. */
export type ValidatedLinkProposal = z.infer<typeof LinkProposalSchema>
