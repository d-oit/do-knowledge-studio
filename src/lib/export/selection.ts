/**
 * Explicit export scope and dependency resolution (Issue #1449).
 *
 * One pure resolver decides what leaves the browser. Every encoder — JSON,
 * Markdown, HTML, PDF, DOCX, OKF and the password-encrypted reader — consumes
 * the plan it returns, so there is exactly one selection semantics and no
 * format can quietly widen it.
 *
 * Two invariants matter more than anything else here:
 *
 * 1. A scope that resolves to nothing stays nothing. There is no code path
 *    that falls back to the whole workspace, because a fallback would export
 *    exactly the knowledge the user was trying to keep in the browser.
 * 2. A record that references something outside the scope is either disclosed
 *    (a foreign-id stub the preview names) or removed *and counted*. Silence is
 *    not an outcome this module can produce.
 */
import type { Entity, Claim } from '@/lib/studio/types'
import type { ValidatedGraph, ValidatedLink, ValidatedMindMap, ValidatedTag } from '@/lib/studio/schema'

/** What the user asked to export. */
export type ExportScope =
  /** Whole-workspace backup: every record, unchanged (the default path). */
  | { kind: 'workspace' }
  /** Hand-picked entity ids. Ids that no longer exist are reported, never ignored. */
  | { kind: 'entities'; entityIds: readonly string[] }
  /** Every entity carrying `tag` (the repository's grouping record; there are no folders). */
  | { kind: 'tag'; tag: string }
  /** The evaluated domain of a saved collection, produced by `saved-search-scope.ts`. */
  | { kind: 'saved-search'; entityIds: readonly string[] }

/** How links crossing the scope boundary are treated. */
export interface DependencyPolicy {
  /**
   * Outgoing links whose target is out of scope: `stub` keeps the reference
   * (and discloses it), `drop` removes it (and records a skip).
   */
  outgoingLinks: 'stub' | 'drop'
  /** Include links that point into the selection from unselected records. */
  includeInboundLinks: boolean
}

/**
 * Lossless-by-default policy: a scoped export keeps its cross-scope references
 * as disclosed id stubs, so selecting fewer entities never silently deletes a
 * relationship the chosen records carried.
 */
export const DEFAULT_DEPENDENCY_POLICY: DependencyPolicy = {
  outgoingLinks: 'stub',
  includeInboundLinks: false,
}

/** The corpus fields an export scope resolves over. */
export interface ExportSelectionSource {
  entities: Entity[]
  claims: Claim[]
  links?: ValidatedLink[]
  tags?: ValidatedTag[]
  graph?: ValidatedGraph
  mindMap?: ValidatedMindMap
}

/** A link kept although one endpoint is out of scope. */
export interface StubLink {
  /** In-scope endpoint that keeps the reference. */
  sourceId: string
  /** The endpoint the reference names. */
  targetId: string
  /** `outgoing` when the source is exported, `inbound` when only the target is. */
  direction: 'outgoing' | 'inbound'
  /** The endpoint that is *not* exported. */
  foreignEntityId: string
  /** Name of the foreign endpoint when the corpus still knows it. */
  foreignEntityName?: string
}

/** What the scope leaves out on purpose (never an accident). */
export interface ExcludedCounts {
  entities: number
  claims: number
  links: number
  tags: number
  /** Graph nodes plus edges, plus mind-map nodes plus edges. */
  canvasNodes: number
}

/** The scoped corpus plus the evidence the preflight renders. */
export interface ExportSelectionPlan {
  /** The scope this plan resolves. */
  scope: ExportScope
  /** Entities in scope, in corpus order. */
  entities: Entity[]
  /** Claims belonging to an included entity; an orphan claim is never exported. */
  claims: Claim[]
  /** Links that survive the selection (empty array when the corpus has none). */
  links: ValidatedLink[]
  /** Tag records used by an included entity (empty array when none survive). */
  tags: ValidatedTag[]
  /** Graph pruned to the selection, or undefined when the corpus has none. */
  graph?: ValidatedGraph
  /** Mind map pruned to the selection, or undefined when the corpus has none. */
  mindMap?: ValidatedMindMap
  /** Requested ids that no longer exist in the corpus. */
  selectedMissingIds: string[]
  /** Cross-scope references kept as disclosed id stubs. */
  stubbedLinks: StubLink[]
  /** Link records removed because their target is out of scope. */
  droppedLinks: number
  /** Everything the scope leaves out on purpose. */
  excluded: ExcludedCounts
  /** Nothing is in scope: callers must refuse rather than export the corpus. */
  empty: boolean
  /** The artifact loses something the scope asked for (missing ids or dropped links). */
  lossy: boolean
}

/** Keeps an array's identity when every item is kept, mirroring `canvas-refs`. */
const filterChanged = <T>(items: T[], keep: (item: T) => boolean): T[] => {
  let changed = false
  const kept: T[] = []
  for (const item of items) {
    if (keep(item)) {
      kept.push(item)
    } else {
      changed = true
    }
  }
  return changed ? kept : items
}

/** Maps an entity id to its name, for naming foreign endpoints in the preflight. */
const buildNameIndex = (entities: Entity[]): Map<string, string> => {
  const index = new Map<string, string>()
  for (const entity of entities) index.set(entity.id, entity.name)
  return index
}

/** Cuts graph nodes and edges down to the entities in scope. */
const pruneGraph = (
  graph: ValidatedGraph | undefined,
  inScope: Set<string>,
): { graph?: ValidatedGraph; removed: number } => {
  if (graph === undefined) return { removed: 0 }
  const nodes = filterChanged(graph.nodes, (node) => inScope.has(node.id))
  const edges = filterChanged(
    graph.edges,
    (edge) => inScope.has(edge.source) && inScope.has(edge.target),
  )
  const removed = graph.nodes.length - nodes.length + (graph.edges.length - edges.length)
  if (removed === 0) return { graph, removed }
  return { graph: { ...graph, nodes, edges }, removed }
}

/** Cuts mind-map nodes and edges down to the entities in scope. */
const pruneMindMap = (
  mindMap: ValidatedMindMap | undefined,
  inScope: Set<string>,
): { mindMap?: ValidatedMindMap; removed: number } => {
  if (mindMap === undefined) return { removed: 0 }
  const nodes = filterChanged(mindMap.nodes, (node) => inScope.has(node.id))
  const edges = filterChanged(
    mindMap.edges,
    (edge) => inScope.has(edge.source) && inScope.has(edge.target),
  )
  const removed = mindMap.nodes.length - nodes.length + (mindMap.edges.length - edges.length)
  if (removed === 0) return { mindMap, removed }
  return { mindMap: { ...mindMap, nodes, edges }, removed }
}

/** Drops inline links an entity carries into out-of-scope entities. */
const stripInlineLinks = (entity: Entity, inScope: Set<string>): Entity => {
  const links = filterChanged(entity.links, (link) => inScope.has(link.targetId))
  return links === entity.links ? entity : { ...entity, links }
}

/** Resolves the ids a scope selects, before the corpus is consulted. */
const selectedIdsFor = (scope: ExportScope, entities: Entity[]): readonly string[] => {
  switch (scope.kind) {
    case 'workspace':
      return entities.map((entity) => entity.id)
    case 'entities':
    case 'saved-search':
      return scope.entityIds
    case 'tag':
      return entities.filter((entity) => entity.tags.includes(scope.tag)).map((entity) => entity.id)
    default:
      return []
  }
}

/** Every corpus id the plan exports, in corpus order. */
const includedEntityIds = (scope: ExportScope, entities: Entity[]): string[] => {
  const selected = new Set(selectedIdsFor(scope, entities))
  return entities.filter((entity) => selected.has(entity.id)).map((entity) => entity.id)
}

/**
 * Resolves one export scope into the scoped corpus and its preflight evidence.
 *
 * @param source - The corpus fields an export would otherwise serialize in full.
 * @param scope - What the user chose to export.
 * @param policy - Dependency treatment for links crossing the scope boundary.
 * @returns The scoped payload (passable straight to every encoder) and the
 *   counts the preflight renders.
 */
export const resolveExportSelection = (
  source: ExportSelectionSource,
  scope: ExportScope,
  policy: DependencyPolicy = DEFAULT_DEPENDENCY_POLICY,
): ExportSelectionPlan => {
  const links = source.links ?? []
  const tags = source.tags ?? []
  const totalCanvas =
    (source.graph?.nodes.length ?? 0) +
    (source.graph?.edges.length ?? 0) +
    (source.mindMap?.nodes.length ?? 0) +
    (source.mindMap?.edges.length ?? 0)

  // The whole-workspace path is deliberately a pass-through: backups must not
  // acquire selection semantics by accident.
  if (scope.kind === 'workspace') {
    return {
      scope,
      entities: source.entities,
      claims: source.claims,
      links,
      tags,
      ...(source.graph !== undefined && { graph: source.graph }),
      ...(source.mindMap !== undefined && { mindMap: source.mindMap }),
      selectedMissingIds: [],
      stubbedLinks: [],
      droppedLinks: 0,
      excluded: { entities: 0, claims: 0, links: 0, tags: 0, canvasNodes: 0 },
      empty: false,
      lossy: false,
    }
  }

  const requested = selectedIdsFor(scope, source.entities)
  const inScope = new Set(includedEntityIds(scope, source.entities))
  const names = buildNameIndex(source.entities)
  const requestedSet = new Set(requested)
  const selectedMissingIds = [...requestedSet].filter(
    (id) => !source.entities.some((entity) => entity.id === id),
  )

  const includedEntities = source.entities.filter((entity) => inScope.has(entity.id))
  const stubbedLinks: StubLink[] = []
  let droppedInline = 0

  const entities = includedEntities.map((entity) => {
    if (policy.outgoingLinks !== 'drop') {
      for (const link of entity.links) {
        if (inScope.has(link.targetId)) continue
        stubbedLinks.push({
          sourceId: entity.id,
          targetId: link.targetId,
          direction: 'outgoing',
          foreignEntityId: link.targetId,
          ...(names.has(link.targetId) && { foreignEntityName: names.get(link.targetId) }),
        })
      }
      return entity
    }
    const stripped = stripInlineLinks(entity, inScope)
    if (stripped !== entity) droppedInline += entity.links.length - stripped.links.length
    return stripped
  })

  let excludedLinks = 0
  let droppedStoreLinks = 0
  const keptLinks: ValidatedLink[] = []
  for (const link of links) {
    const sourceIn = inScope.has(link.sourceId)
    const targetIn = inScope.has(link.targetId)
    if (sourceIn && targetIn) {
      keptLinks.push(link)
      continue
    }
    if (sourceIn && policy.outgoingLinks !== 'drop') {
      keptLinks.push(link)
      stubbedLinks.push({
        sourceId: link.sourceId,
        targetId: link.targetId,
        direction: 'outgoing',
        foreignEntityId: link.targetId,
        ...(names.has(link.targetId) && { foreignEntityName: names.get(link.targetId) }),
      })
      continue
    }
    if (sourceIn && policy.outgoingLinks === 'drop') {
      droppedStoreLinks += 1
      continue
    }
    if (!sourceIn && targetIn && policy.includeInboundLinks) {
      keptLinks.push(link)
      stubbedLinks.push({
        sourceId: link.sourceId,
        targetId: link.targetId,
        direction: 'inbound',
        foreignEntityId: link.sourceId,
        ...(names.has(link.sourceId) && { foreignEntityName: names.get(link.sourceId) }),
      })
      continue
    }
    excludedLinks += 1
  }

  const droppedLinks = droppedInline + droppedStoreLinks

  const claims = source.claims.filter((claim) => inScope.has(claim.entityId))
  const usedTags = new Set<string>()
  for (const entity of entities) for (const tag of entity.tags) usedTags.add(tag)
  const keptTags = tags.filter((tag) => usedTags.has(tag.name))
  const graph = pruneGraph(source.graph, inScope)
  const mindMap = pruneMindMap(source.mindMap, inScope)

  return {
    scope,
    entities,
    claims,
    links: keptLinks,
    tags: keptTags,
    ...(graph.graph !== undefined && { graph: graph.graph }),
    ...(mindMap.mindMap !== undefined && { mindMap: mindMap.mindMap }),
    selectedMissingIds,
    stubbedLinks,
    droppedLinks,
    excluded: {
      entities: source.entities.length - entities.length,
      claims: source.claims.length - claims.length,
      links: excludedLinks,
      tags: tags.length - keptTags.length,
      canvasNodes: totalCanvas - ((graph.graph?.nodes.length ?? 0) + (graph.graph?.edges.length ?? 0) +
        (mindMap.mindMap?.nodes.length ?? 0) + (mindMap.mindMap?.edges.length ?? 0)),
    },
    empty: entities.length === 0,
    lossy: selectedMissingIds.length > 0 || droppedLinks > 0,
  }
}

/** Number of entities a plan exports, for copy that has to state the scope. */
export const planTotalEntities = (plan: ExportSelectionPlan): number =>
  plan.entities.length + plan.excluded.entities

/** Unique foreign endpoints a plan only names as stubs, in first-seen order. */
export const planStubTargets = (plan: ExportSelectionPlan): { id: string; name?: string }[] => {
  const seen = new Map<string, string | undefined>()
  for (const stub of plan.stubbedLinks) {
    if (!seen.has(stub.foreignEntityId)) seen.set(stub.foreignEntityId, stub.foreignEntityName)
  }
  return [...seen].map(([id, name]) => ({ id, ...(name !== undefined && { name }) }))
}
