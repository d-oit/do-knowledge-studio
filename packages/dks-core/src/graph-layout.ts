/**
 * Topology-aware graph layout semantics (Issue #1450).
 *
 * The studio canvas used to label an array-index grid "hierarchical" and leave
 * "force" nodes where the procedural scatter put them; neither mode read a
 * single link. This module owns what the graph *means* — a normalized topology,
 * a rooted parent→child level assignment, and the versioned signature a solver
 * uses to discard stale work. Coordinates live in `graph-layout-coordinates.ts`.
 *
 * Everything here is pure and deterministic:
 *
 * - Nodes and links are normalized and sorted with a code-unit comparison (not
 *   `localeCompare`, which varies by ICU/locale), so two isomorphic graphs built
 *   in different insertion orders produce identical results.
 * - Structural facts the graph cannot satisfy (cycles, multiple parents,
 *   disconnected groups, links to nodes outside the corpus) are never silently
 *   dropped: they are reported as `LayoutWarning`s the caller can surface.
 */

/**
 * Version of the layout maths. Changes the signature whenever coordinates could.
 *
 * 2 — the signature encodes node ids and links with a length prefix, because a
 * plain `join(',')` could not tell the single id `a,b` from the ids `a` and `b`
 * and two different graphs would share a signature.
 */
export const STRUCTURAL_LAYOUT_VERSION = 2

/**
 * Largest corpus a structural layout attempts. Above this the view keeps its
 * fast incremental grid and says so (`LayoutApplicationMode` in the view
 * adapter), instead of blocking on an O(n²)-ish relaxation.
 */
export const STRUCTURAL_LAYOUT_NODE_LIMIT = 1200

/** Bounded relaxation budget for the force layout, in iterations. */
export const FORCE_LAYOUT_MAX_ITERATIONS = 120

/**
 * Largest corpus the force relaxation attempts.
 *
 * A relaxation step is O(nodes × neighbours) per iteration, so it is far more
 * expensive than the linear hierarchy pass. Measured on the development machine
 * (see plans/302): 12 iterations cost ~21 ms at 300 nodes and ~38 ms at 600, so
 * 600 is the largest corpus one frame-sized slice can carry. Larger corpora keep
 * their procedural placement and report the fallback instead.
 */
export const FORCE_LAYOUT_NODE_LIMIT = 600

/** Vertical distance between two hierarchy levels, in graph units. */
export const LEVEL_GAP_PX = 140

/** Horizontal distance between siblings on one hierarchy level. */
export const SIBLING_GAP_PX = 200

/** Horizontal gutter between two disconnected component blocks. */
export const COMPONENT_GAP_PX = 260

/** Breathing room kept between the layout's bounding box and the origin. */
export const LAYOUT_MARGIN_PX = 80

/** Spring stiffness pulling linked nodes to `SIBLING_GAP_PX` apart, per iteration. */
export const FORCE_SPRING_STRENGTH = 0.12

/** Longest distance one node may travel in a single iteration, in graph units. */
export const FORCE_MAX_STEP_PX = SIBLING_GAP_PX / 4

/** Minimal structural shape of a node: layouts only need identity. */
export interface LayoutNodeLike {
  readonly id: string
}

/** One directed connection: `from` is the parent, `to` its child. */
export interface LayoutLinkLike {
  readonly from: string
  readonly to: string
}

/** A laid-out coordinate in graph units. */
export interface LayoutPoint {
  id: string
  x: number
  y: number
}

/** Why a graph's structure could not be expressed as asked. */
export type LayoutWarningCode =
  | 'duplicate-node'
  | 'self-link'
  | 'unknown-link'
  | 'duplicate-link'
  | 'disconnected'
  | 'multi-parent'
  | 'cycle'

/** One structural fact the layout worked around, naming the nodes involved. */
export interface LayoutWarning {
  code: LayoutWarningCode
  /** Ids the warning is about, sorted, so warnings compare structurally. */
  nodeIds: string[]
}

/** A corpus reduced to the structure a layout reads. */
export interface LayoutTopology {
  /** Every distinct node id, sorted. */
  nodeIds: string[]
  /** Distinct, known, non-self links between corpus nodes, sorted. */
  links: LayoutLinkLike[]
  warnings: LayoutWarning[]
}

/** Code-unit comparison: deterministic across platforms, unlike `localeCompare`. */
export const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Sorted distinct copy of `ids`. */
const uniqueSorted = (ids: readonly string[]): string[] =>
  Array.from(new Set(ids)).sort(compareIds)

/** First element of a non-empty sorted list, or an empty string for an empty one. */
const firstOf = (ids: readonly string[]): string => ids[0] ?? ''

/** Inserts `id` into the sorted array `into`, preserving order. */
const insertSorted = (into: string[], id: string): void => {
  const at = into.findIndex((existing) => compareIds(existing, id) > 0)
  if (at === -1) into.push(id)
  else into.splice(at, 0, id)
}

/** Adjacency in one direction: id → sorted neighbour ids. */
const buildAdjacency = (
  nodeIds: readonly string[],
  links: readonly LayoutLinkLike[],
  kind: 'children' | 'parents',
): Map<string, string[]> => {
  const adjacency = new Map<string, string[]>(nodeIds.map((id) => [id, []]))
  for (const link of links) {
    const from = kind === 'children' ? link.from : link.to
    const to = kind === 'children' ? link.to : link.from
    adjacency.get(from)?.push(to)
  }
  for (const bucket of adjacency.values()) bucket.sort(compareIds)
  return adjacency
}

/**
 * Undirected connected components of the corpus, each sorted, ordered by their
 * smallest id. Isolated nodes are components of one.
 */
const computeComponents = (
  nodeIds: readonly string[],
  links: readonly LayoutLinkLike[],
): string[][] => {
  const adjacency = new Map<string, string[]>(nodeIds.map((id) => [id, []]))
  for (const link of links) {
    adjacency.get(link.from)?.push(link.to)
    adjacency.get(link.to)?.push(link.from)
  }
  const visited = new Set<string>()
  const components: string[][] = []
  for (const id of nodeIds) {
    if (visited.has(id)) continue
    visited.add(id)
    const members: string[] = []
    const stack: string[] = [id]
    while (stack.length > 0) {
      const current = stack.pop() ?? ''
      members.push(current)
      for (const next of adjacency.get(current) ?? []) {
        if (visited.has(next)) continue
        visited.add(next)
        stack.push(next)
      }
    }
    components.push(members.sort(compareIds))
  }
  return components
}

/**
 * Connected components of a topology, each sorted, ordered by smallest id.
 * Isolated nodes are components of one.
 */
export const topologyComponents = (topology: LayoutTopology): string[][] =>
  computeComponents(topology.nodeIds, topology.links)

/** Component index per node id, matching `computeComponents` order. */
const componentIndexOf = (
  nodeIds: readonly string[],
  links: readonly LayoutLinkLike[],
): Map<string, number> => {
  // A `Map` keyed by a corpus id: a plain object would make every write a
  // computed-key assignment, i.e. an object-injection sink (LESSON-063).
  const index = new Map<string, number>()
  computeComponents(nodeIds, links).forEach((members, componentIndex) => {
    for (const id of members) index.set(id, componentIndex)
  })
  return index
}

/**
 * Reduce a corpus and its links to a canonical topology.
 *
 * Duplicate nodes and links are collapsed, self-links and links to ids outside
 * the corpus are dropped, and each of those facts becomes a warning. Corpus-wide
 * facts (disconnected components, nodes with more than one parent) are reported
 * here too, because they are properties of the topology every layout shares.
 */
export const normalizeTopology = (
  nodeIds: readonly string[],
  links: readonly LayoutLinkLike[],
): LayoutTopology => {
  const warnings: LayoutWarning[] = []
  const seen = new Set<string>()
  const duplicateNodes = new Set<string>()
  for (const id of nodeIds) {
    if (seen.has(id)) duplicateNodes.add(id)
    else seen.add(id)
  }
  if (duplicateNodes.size > 0) {
    warnings.push({ code: 'duplicate-node', nodeIds: uniqueSorted([...duplicateNodes]) })
  }

  const selfLinked = new Set<string>()
  const unknown = new Set<string>()
  const duplicateLinks = new Set<string>()
  const kept: LayoutLinkLike[] = []
  const seenLinks = new Set<string>()
  for (const link of links) {
    if (link.from === link.to) {
      selfLinked.add(link.from)
      continue
    }
    const fromKnown = seen.has(link.from)
    const toKnown = seen.has(link.to)
    if (!fromKnown || !toKnown) {
      if (!fromKnown) unknown.add(link.from)
      if (!toKnown) unknown.add(link.to)
      continue
    }
    const key = `${link.from}\u0000${link.to}`
    if (seenLinks.has(key)) {
      duplicateLinks.add(link.from)
      duplicateLinks.add(link.to)
      continue
    }
    seenLinks.add(key)
    kept.push({ from: link.from, to: link.to })
  }
  if (selfLinked.size > 0) {
    warnings.push({ code: 'self-link', nodeIds: uniqueSorted([...selfLinked]) })
  }
  if (unknown.size > 0) {
    warnings.push({ code: 'unknown-link', nodeIds: uniqueSorted([...unknown]) })
  }
  if (duplicateLinks.size > 0) {
    warnings.push({ code: 'duplicate-link', nodeIds: uniqueSorted([...duplicateLinks]) })
  }

  const sortedNodeIds = uniqueSorted(nodeIds)
  const sortedLinks = kept.sort((a, b) => compareIds(a.from, b.from) || compareIds(a.to, b.to))

  const components = computeComponents(sortedNodeIds, sortedLinks)
  if (components.length > 1) {
    warnings.push({
      code: 'disconnected',
      nodeIds: components.slice(1).map(firstOf).sort(compareIds),
    })
  }

  const parentCount = new Map<string, number>(sortedNodeIds.map((id) => [id, 0]))
  for (const link of sortedLinks) {
    parentCount.set(link.to, (parentCount.get(link.to) ?? 0) + 1)
  }
  const multiParent = sortedNodeIds.filter((id) => (parentCount.get(id) ?? 0) > 1)
  if (multiParent.length > 0) {
    warnings.push({ code: 'multi-parent', nodeIds: multiParent })
  }

  return { nodeIds: sortedNodeIds, links: sortedLinks, warnings }
}

/** Rooted parent→child level assignment for a topology. */
export interface HierarchyLevels {
  /** Level index → ids on that level, each sorted; level 0 holds the roots. */
  levels: string[][]
  /** Id → level index (0 for a root). */
  levelOf: ReadonlyMap<string, number>
  /** Id → disconnected component index. */
  componentOf: ReadonlyMap<string, number>
  /** Highest level index. */
  depth: number
  warnings: LayoutWarning[]
}

/**
 * Levels for the nodes a cycle stranded, below whichever parents are placed.
 *
 * A directed cycle has no layering at all: every member waits on another. The
 * smallest stranded id is therefore broken first — allowed one upward edge — and
 * the rest of the cycle then stacks below it. The loop always terminates because
 * each pass places at least one node, which is why no iteration cap is needed.
 */
const levelStrandedNodes = (
  stranded: readonly string[],
  parents: ReadonlyMap<string, readonly string[]>,
  levelOf: Map<string, number>,
  placed: Set<string>,
): void => {
  let unresolved = [...stranded]
  while (unresolved.length > 0) {
    const next: string[] = []
    for (const id of unresolved) {
      const incoming = parents.get(id) ?? []
      if (!incoming.every((parent) => placed.has(parent))) {
        next.push(id)
        continue
      }
      const level = incoming.reduce(
        (deepest, parent) => Math.max(deepest, (levelOf.get(parent) ?? 0) + 1),
        0,
      )
      levelOf.set(id, level)
      placed.add(id)
    }
    const wedged = next.length === unresolved.length
    const broken = wedged ? next[0] ?? '' : ''
    if (!wedged) {
      unresolved = next
      continue
    }
    const anchored = (parents.get(broken) ?? []).reduce(
      (deepest, parent) =>
        placed.has(parent) ? Math.max(deepest, (levelOf.get(parent) ?? 0) + 1) : deepest,
      0,
    )
    levelOf.set(broken, anchored)
    placed.add(broken)
    unresolved = next.slice(1)
  }
}

/** Longest-path layering for the acyclic part of a topology. */
const levelAcyclicNodes = (
  topology: LayoutTopology,
  children: ReadonlyMap<string, readonly string[]>,
  parents: ReadonlyMap<string, readonly string[]>,
  levelOf: Map<string, number>,
  placed: Set<string>,
): void => {
  const remainingParents = new Map<string, number>(
    topology.nodeIds.map((id) => [id, parents.get(id)?.length ?? 0]),
  )
  const ready = topology.nodeIds.filter((id) => (remainingParents.get(id) ?? 0) === 0)
  while (ready.length > 0) {
    const id = ready.shift() ?? ''
    placed.add(id)
    for (const child of children.get(id) ?? []) {
      const candidate = (levelOf.get(id) ?? 0) + 1
      levelOf.set(child, Math.max(levelOf.get(child) ?? 0, candidate))
      const left = (remainingParents.get(child) ?? 0) - 1
      remainingParents.set(child, left)
      if (left === 0) insertSorted(ready, child)
    }
  }
}

/**
 * Assign every node a parent→child level.
 *
 * Levels are the longest path from any root, so a node with several parents sits
 * below *all* of them (reported as `multi-parent`). Roots — nodes with no
 * incoming link — are level 0. A directed cycle cannot be layered at all, so it
 * is reported and broken at its smallest id: one edge is allowed to point
 * upward and the rest of the cycle stacks below it, which is deterministic and
 * keeps every node on a real level instead of collapsing the cycle to one row.
 */
export const computeHierarchyLevels = (topology: LayoutTopology): HierarchyLevels => {
  const children = buildAdjacency(topology.nodeIds, topology.links, 'children')
  const parents = buildAdjacency(topology.nodeIds, topology.links, 'parents')
  const levelOf = new Map<string, number>()
  const placed = new Set<string>()
  const warnings = [...topology.warnings]

  levelAcyclicNodes(topology, children, parents, levelOf, placed)
  const stranded = topology.nodeIds.filter((id) => !placed.has(id))
  if (stranded.length > 0) {
    warnings.push({ code: 'cycle', nodeIds: stranded })
    levelStrandedNodes(stranded, parents, levelOf, placed)
  }

  let depth = 0
  for (const level of levelOf.values()) depth = Math.max(depth, level)
  // Every node gets a level, roots at 0 included: the placement arithmetic reads
  // `levelOf` for all of them, so a missing root would silently fall back to 0.
  // The buckets are a `Map` rather than an indexed array, which keeps the writes
  // keyed rather than computed-index assignments.
  const levelOfAll = new Map<string, number>()
  const buckets = new Map<number, string[]>()
  for (const id of topology.nodeIds) {
    const level = levelOf.get(id) ?? 0
    levelOfAll.set(id, level)
    const bucket = buckets.get(level)
    if (bucket) bucket.push(id)
    else buckets.set(level, [id])
  }
  const levels: string[][] = Array.from({ length: depth + 1 }, (_, index) => {
    return buckets.get(index) ?? []
  })

  return {
    levels,
    levelOf: levelOfAll,
    componentOf: componentIndexOf(topology.nodeIds, topology.links),
    depth,
    warnings,
  }
}

/** Direction a hierarchy is read in: are children drawn below or above parents? */
export type HierarchyDirection = 'children-below' | 'children-above'

/** The three structural modes this package implements. */
export type StructuralLayoutKind = 'hierarchical' | 'radial' | 'force'

/**
 * Versioned signature of everything a layout reads.
 *
 * A solver result is only applicable when the signature it was computed from
 * still matches the live one, so stale work can never overwrite newer
 * positions.
 */
/**
 * Unambiguous encoding of a list of ids: each entry carries its own length.
 *
 * `join(',')` cannot distinguish the ids `a,b` from `a` and `b`, so two different
 * graphs would share a signature and a solver result from one could be read as
 * current for the other. The length prefix makes the encoding injective without
 * escaping or JSON.stringify.
 */
const encodeIds = (ids: readonly string[]): string =>
  ids.map((id) => `${id.length}:${id}`).join(',')

/**
 * Versioned signature of a topology.
 *
 * Covers everything the structural modes read: the id set, the links, the mode
 * and the reading direction. Force also reads the caller's coordinates; the
 * studio adds those (see `coordinateSignature`).
 */
export const layoutSignature = (
  topology: LayoutTopology,
  kind: StructuralLayoutKind,
  direction?: HierarchyDirection,
): string => {
  const nodes = encodeIds(topology.nodeIds)
  const links = topology.links
    .map((link) => `${link.from.length}:${link.from}>${link.to.length}:${link.to}`)
    .join(',')
  return [STRUCTURAL_LAYOUT_VERSION, kind, direction ?? '-', nodes, links].join('|')
}
