import { z } from 'zod'
import { sanitizeUrl } from '../security'
import { validateOllamaUrl } from '../ai/url-guard'
import { SavedGraphViewsSchema } from './graph-views'
import { CustomTypeDefSchema } from './custom-types'
import { SavedSearchesSchema } from './saved-searches'
import { PropertyPredicatesSchema } from './property-predicates'
import { SynthesisProposalSchema } from '../synthesis/schema'
import { VIEW_IDS } from './types'

/** Zod enum schema for EntityType (built-in types only). */
export const EntityTypeSchema = z.enum(['note', 'concept', 'person', 'project'])

/**
 * Zod schema for plugin-registered custom entity type ids: a non-blank string
 * of at most 64 characters. Validates runtime-registered types so persisted
 * entities with custom types pass hydration.
 */
export const CustomEntityTypeSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((s) => s.trim().length > 0, { message: 'Entity type must be a non-blank string' })

/** Zod schema for any runtime entity type: built-in unions or custom strings. */
export const AnyEntityTypeSchema = z.union([EntityTypeSchema, CustomEntityTypeSchema])

/**
 * Zod schema for a type value that can be PERSISTED on an entity or graph
 * node. Rejects the `'all'` filter sentinel: that string is a query filter,
 * never a stored entity type.
 */
export const StoredEntityTypeSchema = z.union([
  EntityTypeSchema,
  CustomEntityTypeSchema.refine((type) => type !== 'all', {
    message: 'Entity type cannot be "all"',
  }),
])

/** Zod enum schema for VerificationStatus. */
export const VerificationStatusSchema = z.enum(['unverified', 'verified', 'disputed'])

/** Zod object schema validating an Entity record. */
export const EntitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: StoredEntityTypeSchema,
  description: z.string(),
  content: z.string(),
  sourceUrl: z
    .string()
    .url()
    .refine((url) => sanitizeUrl(url) !== '', {
      message: 'Invalid or unsafe source URL protocol',
    })
    .optional(),
  tags: z.array(z.string()),
  aliases: z.array(z.string()).default([]),
  /** Structured values keyed by custom-type field id (Slice 2); defaulted so older records hydrate. */
  properties: z.record(z.string(), z.string()).optional().default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
  links: z.array(
    z.object({
      targetId: z.string(),
      relation: z.string(),
    }),
  ),
})

/** Zod object schema validating a Claim record. */
export const ClaimSchema = z.object({
  id: z.string().min(1),
  entityId: z.string().min(1),
  statement: z.string().min(1),
  evidence: z.string().optional(),
  confidence: z.number().min(0).max(1),
  verification: VerificationStatusSchema,
  source: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  version: z.number().int().min(1).default(1),
  editHistory: z.array(z.object({
    statement: z.string(),
    editedAt: z.string(),
  })).default([]),
  lastReviewedAt: z.string().optional(),
  consecutiveVerifications: z.number().int().min(0).optional(),
})

/** Zod schema validating a node in the knowledge graph export. */
export const GraphNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  type: StoredEntityTypeSchema,
  x: z.number(),
  y: z.number(),
})

/** Zod schema validating an edge in the knowledge graph export. */
export const GraphEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string(),
  target: z.string(),
  relation: z.string(),
})

/** Zod schema validating the full knowledge graph export payload. */
export const GraphSchema = z.object({
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
})

/** Zod schema validating a node in the mind map export. */
export const MindMapNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  type: StoredEntityTypeSchema,
  x: z.number().optional(),
  y: z.number().optional(),
})

/** Zod schema validating an edge in the mind map export. */
export const MindMapEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string(),
  target: z.string(),
  relation: z.string(),
})

/** Zod schema validating the full mind map export payload. */
export const MindMapSchema = z.object({
  nodes: z.array(MindMapNodeSchema),
  edges: z.array(MindMapEdgeSchema),
})

/** Zod schema validating a link between two entities in an export. */
export const LinkSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string(),
  targetId: z.string(),
  type: z.string(),
  createdAt: z.string(),
})

/** Zod schema validating a tag in an export payload. */
export const TagSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  color: z.string().optional(),
})

/** Zod schema validating the full JSON export payload (ADR 010 v1). */
export const ExportPayloadSchema = z.object({
  version: z.number(),
  exportedAt: z.string(),
  entities: z.array(EntitySchema),
  claims: z.array(ClaimSchema),
  graph: GraphSchema.optional(),
  mindMap: MindMapSchema.optional(),
  links: z.array(LinkSchema).optional(),
  tags: z.array(TagSchema).optional(),
})

/** Zod schema validating a chat citation reference in a persisted message. */
export const ChatCitationSchema = z.object({
  entityId: z.string(),
  entityName: z.string(),
  snippet: z.string(),
})

/** Zod schema validating a chat message record in the persistence envelope. */
export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  citations: z.array(ChatCitationSchema).optional(),
  timestamp: z.string(),
})

/**
 * Zod schema validating the localStorage persistence envelope.
 *
 * Unknown keys are deliberately stripped. A format change must bump the
 * Zustand envelope version so older builds refuse, rather than rewrite, data.
 */
export const PersistedEnvelopeSchema = z.object({
  // Middleware metadata: zustand keeps this OUTSIDE the state object
  // (({ state, version })), so it is absent from every normal hydration.
  version: z.number().int().positive().optional(),
  entities: z.array(EntitySchema),
  claims: z.array(ClaimSchema),
  graph: GraphSchema.nullable().optional(),
  mindMap: MindMapSchema.nullable().optional(),
  links: z.array(LinkSchema).nullable().optional(),
  tags: z.array(TagSchema).nullable().optional(),
  // Durable UI preferences. Optional: envelopes written before these keys
  // existed must still load — user data below stays strictly required.
  // Every partialize key must appear here — enforced by a guard test.
  chat: z.array(ChatMessageSchema).optional(),
  currentView: z
    .enum(VIEW_IDS)
    .optional(),
  typeFilter: z.union([AnyEntityTypeSchema, z.literal('all')]).optional(),
  sortBy: z.enum(['name', 'created', 'updated']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  // Advanced filters and layout, persisted alongside the sort controls.
  // Defaulted (not merely optional) so a payload written before these keys
  // existed hydrates to the same values the store would have shown anyway:
  // the parsing step fills them in, so no reader has to guess.
  tagQuery: z.string().default(''),
  hasDescriptionOnly: z.boolean().default(false),
  // Structured property filters (Plan 299). A tolerant transform, not a strict
  // array: a corrupt filter must degrade to "no predicate" so it can never
  // reject the envelope and quarantine the corpus behind it.
  propertyPredicates: PropertyPredicatesSchema.optional().default([]),
  viewMode: z.enum(['grid', 'list']).default('grid'),
  showAll: z.boolean().default(false),
  rightPanelOpen: z.boolean().optional(),
  // Named graph canvas views (#1058). Defaulted so an envelope written before
  // saved views existed hydrates to an empty list rather than undefined.
  graphViews: SavedGraphViewsSchema.optional().default([]),
  // User-defined entity types (Plan 242 Wave 3). Defaulted so an envelope
  // written before they existed hydrates to an empty list.
  customEntityTypes: z.array(CustomTypeDefSchema).optional().default([]),
  // Review inbox (#1057). Defaulted for the same reason: an envelope written
  // before the inbox existed hydrates to an empty inbox.
  proposals: z.array(SynthesisProposalSchema).optional().default([]),
  // Saved collections (ADR 060, #1137). Optional without a default like
  // Claim.lastReviewedAt: an envelope written before collections existed
  // validates and re-serializes byte-identically, and hydration fills the
  // runtime slice with an empty list instead of the schema materializing one.
  savedSearches: SavedSearchesSchema.optional(),
})

/** Type of a validated entity record. */
export type ValidatedEntity = z.infer<typeof EntitySchema>
/** Type of a validated claim record. */
export type ValidatedClaim = z.infer<typeof ClaimSchema>
/** Type of a validated graph node. */
export type ValidatedGraphNode = z.infer<typeof GraphNodeSchema>
/** Type of a validated graph edge. */
export type ValidatedGraphEdge = z.infer<typeof GraphEdgeSchema>
/** Type of a validated knowledge graph payload. */
export type ValidatedGraph = z.infer<typeof GraphSchema>
/** Type of a validated mind map node. */
export type ValidatedMindMapNode = z.infer<typeof MindMapNodeSchema>
/** Type of a validated mind map edge. */
export type ValidatedMindMapEdge = z.infer<typeof MindMapEdgeSchema>
/** Type of a validated mind map payload. */
export type ValidatedMindMap = z.infer<typeof MindMapSchema>
/** Type of a validated link between entities. */
export type ValidatedLink = z.infer<typeof LinkSchema>
/** Type of a validated tag record. */
export type ValidatedTag = z.infer<typeof TagSchema>
/** Type of a validated JSON export payload. */
export type ValidatedExportPayload = z.infer<typeof ExportPayloadSchema>
/** Type of a validated chat citation reference. */
export type ValidatedChatCitation = z.infer<typeof ChatCitationSchema>
/** Type of a validated chat message record. */
export type ValidatedChatMessage = z.infer<typeof ChatMessageSchema>
/** Type of a validated localStorage persistence envelope. */
export type ValidatedPersistedEnvelope = z.infer<typeof PersistedEnvelopeSchema>

/** Zod schema validating stored AI provider settings before decryption. */
export const StoredSettingsSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  encryptedApiKey: z.string().optional(),
  apiKey: z.string().optional(),
  augmentWithLocal: z.boolean().optional().default(true),
  ollamaCpuOnly: z.boolean().optional().default(true),
  allowWebResearch: z.boolean().optional().default(false),
  /**
   * Consent to keep a bounded excerpt of each fetched page in a research
   * receipt (#1459). Absent (older records) means no retention.
   */
  retainResearchExcerpts: z.boolean().optional().default(false),
  ollamaBaseUrl: z
    .string()
    .refine(
      (url) => {
        try {
          validateOllamaUrl(url)
          return true
        } catch {
          return false
        }
      },
      { message: 'Invalid Ollama base URL or forbidden host/protocol' },
    )
    .optional(),
  localDevice: z.enum(['wasm', 'webgpu']).optional().default('wasm'),
})

/** Type of validated stored AI provider settings, before credential decryption. */
export type ValidatedStoredSettings = z.infer<typeof StoredSettingsSchema>

/** Describes a single validation failure with the offending data path. */
export interface ValidationError {
  path: string
  message: string
}

/** Validate unknown data against the persisted envelope schema. */
export const validatePersistedState = (
  data: unknown,
): { success: true; data: ValidatedPersistedEnvelope } | { success: false; errors: ValidationError[] } => {
  const result = PersistedEnvelopeSchema.safeParse(data)
  if (result.success) {
    return { success: true, data: result.data }
  }
  return {
    success: false,
    errors: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  }
}

/** Validate unknown data against the export payload schema. */
export const validateImportPayload = (
  data: unknown,
): { success: true; data: ValidatedExportPayload } | { success: false; errors: ValidationError[] } => {
  const result = ExportPayloadSchema.safeParse(data)
  if (result.success) {
    return { success: true, data: result.data }
  }
  return {
    success: false,
    errors: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  }
}

/** Zod schema for validating persisted recovery snapshot structure. */
export const RecoverySnapshotSchema = z.object({
  snapshot: z.object({
    entities: z.array(EntitySchema),
    claims: z.array(ClaimSchema),
    entityHistory: z.array(
      z.object({
        entities: z.array(EntitySchema),
        claims: z.array(ClaimSchema),
        canvas: z
          .object({
            graph: GraphSchema.optional(),
            mindMap: MindMapSchema.optional(),
            links: z.array(LinkSchema).optional(),
          })
          .optional(),
      }),
    ),
    historyIndex: z.number(),
    graph: GraphSchema.optional(),
    mindMap: MindMapSchema.optional(),
    links: z.array(LinkSchema).optional(),
    tags: z.array(TagSchema).optional(),
    // Saved collections (ADR 060); snapshots written before they existed
    // restore the current list rather than deleting it.
    savedSearches: SavedSearchesSchema.optional(),
    // Saved views and custom type definitions travel with the corpus (#1332).
    // Optional so legacy snapshots written before these fields existed still
    // parse: a restore without the keys keeps the store's current values,
    // while new snapshots always carry both (even empty).
    graphViews: SavedGraphViewsSchema.optional(),
    customEntityTypes: z.array(CustomTypeDefSchema).optional(),
  }),
  timestamp: z.number(),
  ttl: z.number().optional(),
})
