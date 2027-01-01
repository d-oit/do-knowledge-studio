/**
 * Opt-in bridge proposal tools (#1139, shared envelope #1466).
 *
 * `propose_claim` / `propose_entity` / `propose_link` are advertised only when
 * `DKS_MCP_BRIDGE=propose`. Each one returns a complete `dks.proposal-batch`
 * document built with the same `dks-core` schema Studio imports with, next to
 * the legacy `kind` / `proposedAt` / `proposal` fields older consumers read.
 * Nothing is written: the bundle is read to build provenance only.
 */

import {
  buildBundleSource,
  buildProposalBatch,
  buildProposalItem,
  computeConceptRevision,
  type LibraryIndex,
  type ProposalItemDraft,
} from 'dks-core'
import { z } from 'zod'
import { fail, ok, validated, type ToolHandler, type ToolResult, type ToolSource } from './tool-result.js'

/** Bundle facts the server can add to a proposal envelope (optional). */
export type ProposalSource = ToolSource

/** Opt-in bridge flag: `DKS_MCP_BRIDGE=propose` exposes propose_* tools. Default off. */
export const isBridgeEnabled = (): boolean => process.env.DKS_MCP_BRIDGE === 'propose'

/** Zod schema for the `propose_claim` bridge tool. */
const ProposeClaimSchema = z.object({
  entityRef: z.string().min(1).max(500),
  statement: z.string().min(1).max(2000),
  confidence: z.number().min(0).max(1).optional(),
  source: z.string().max(500).optional(),
})

/** Zod schema for the `propose_entity` bridge tool. */
const ProposeEntitySchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(['note', 'concept', 'person', 'project']).optional(),
  description: z.string().max(2000).optional(),
  content: z.string().max(50_000).optional(),
  tags: z.array(z.string().max(80)).max(50).optional(),
})

/** Zod schema for the `propose_link` bridge tool. */
const ProposeLinkSchema = z.object({
  from: z.string().min(1).max(500),
  to: z.string().min(1).max(500),
  relation: z.string().min(1).max(80),
})

/** Bundle facts the server can add to a proposal envelope (optional). */
/**
 * Serializes a proposal as ONE importable shared batch (#1466).
 *
 * The result is a complete `dks.proposal-batch` document, so an agent can save
 * the tool result verbatim as a local JSON file and Studio validates it with
 * the same schema this server wrote it with. The legacy `kind`,
 * `requiresReview`, `proposedAt` and `proposal` fields are kept for existing
 * consumers; `parseProposalBatch` tolerates them as unknown envelope keys.
 * Nothing is written: the bundle is read to build provenance only.
 */
const proposal = (
  kind: 'claim' | 'entity' | 'link',
  legacyPayload: Record<string, unknown>,
  draft: ProposalItemDraft,
  index: LibraryIndex,
  source: ProposalSource | undefined,
): ToolResult => {
  const item = buildProposalItem(draft)
  const batch = buildProposalBatch({
    source: buildBundleSource(index.all(), source?.okfVersion),
    items: [item],
    createdAt: draft.proposedAt,
  })
  // Legacy consumer fields first, then the batch: `requiresReview` comes from
  // the batch schema alone, so the promise has exactly one source.
  return ok({ kind, proposedAt: draft.proposedAt, proposal: legacyPayload, ...batch })
}

/** `propose_claim`: build a claim proposal anchored to a bundle concept. */
export const proposeClaimTool: ToolHandler = (args, index, source) =>
  validated(ProposeClaimSchema, args, index, (parsed, idx) => {
    const resolved = idx.resolve(parsed.entityRef)
    if ('error' in resolved) return fail(resolved.error)
    const concept = resolved.concept
    const payload = {
      kind: 'claim' as const,
      statement: parsed.statement,
      ...(parsed.confidence !== undefined ? { confidence: parsed.confidence } : {}),
      ...(parsed.source !== undefined ? { source: parsed.source } : {}),
    }
    return proposal(
      'claim',
      {
        entityId: concept.id,
        entityName: concept.name,
        statement: parsed.statement,
        ...(parsed.confidence !== undefined ? { confidence: parsed.confidence } : {}),
        ...(parsed.source !== undefined ? { source: parsed.source } : {}),
      },
      {
        proposedAt: new Date().toISOString(),
        payload,
        source: {
          conceptId: concept.id,
          conceptName: concept.name,
          conceptRevision: computeConceptRevision(concept),
        },
      },
      idx,
      source,
    )
  })

/** `propose_entity`: build a new-entity proposal (no bundle write). */
export const proposeEntityTool: ToolHandler = (args, index, source) =>
  validated(ProposeEntitySchema, args, index, (parsed, idx) =>
    proposal(
      'entity',
      {
        name: parsed.name,
        ...(parsed.type !== undefined ? { type: parsed.type } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        ...(parsed.content !== undefined ? { content: parsed.content } : {}),
        ...(parsed.tags !== undefined ? { tags: parsed.tags } : {}),
      },
      {
        proposedAt: new Date().toISOString(),
        payload: {
          kind: 'entity' as const,
          name: parsed.name,
          ...(parsed.type !== undefined ? { entityType: parsed.type } : {}),
          ...(parsed.description !== undefined ? { description: parsed.description } : {}),
          ...(parsed.content !== undefined ? { content: parsed.content } : {}),
          ...(parsed.tags !== undefined ? { tags: parsed.tags } : {}),
        },
      },
      idx,
      source,
    ),
  )

/** `propose_link`: build a relation proposal between two bundle concepts. */
export const proposeLinkTool: ToolHandler = (args, index, source) =>
  validated(ProposeLinkSchema, args, index, (parsed, idx) => {
    const from = idx.resolve(parsed.from)
    if ('error' in from) return fail(from.error)
    const to = idx.resolve(parsed.to)
    if ('error' in to) return fail(to.error)
    return proposal(
      'link',
      {
        sourceId: from.concept.id,
        targetId: to.concept.id,
        relation: parsed.relation,
      },
      {
        proposedAt: new Date().toISOString(),
        payload: {
          kind: 'link' as const,
          sourceConceptId: from.concept.id,
          targetConceptId: to.concept.id,
          targetConceptName: to.concept.name,
          relation: parsed.relation,
        },
        source: {
          conceptId: from.concept.id,
          conceptName: from.concept.name,
          conceptRevision: computeConceptRevision(from.concept),
        },
      },
      idx,
      source,
    )
  })

