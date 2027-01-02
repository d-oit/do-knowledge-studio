/**
 * Topology-aware layout modes for the studio graph canvas (Issue #1450).
 *
 * The three toolbar modes now mean something structural, and the fast
 * incremental index grid that used to impersonate all of them is kept under its
 * own name — `gridFallbackLayout` — for corpora too large to solve.
 *
 * The coordinate maths lives in `dks-core/graph-layout`; this adapter only
 * converts studio nodes and edges into a topology, applies authored pins, and
 * reports which of the two paths produced the result so the view can say so.
 */
import {
  FORCE_LAYOUT_NODE_LIMIT,
  STRUCTURAL_LAYOUT_NODE_LIMIT,
  layoutSignature,
  normalizeTopology,
  type HierarchyDirection,
  type LayoutPoint,
  type LayoutTopology,
  type LayoutWarning,
  type StructuralLayoutKind,
} from 'dks-core/graph-layout'
import {
  forceLayout,
  hierarchicalLayout,
  radialLayout,
  type StructuralLayoutResult,
} from 'dks-core/graph-layout-coordinates'
import type { GraphLayout } from './graph-snapshot'
import type { GraphEdge, GraphNode } from './types'

export {
  FORCE_LAYOUT_NODE_LIMIT,
  STRUCTURAL_LAYOUT_NODE_LIMIT,
  type HierarchyDirection,
  type LayoutWarning,
}

/** Origin of the fallback grid, in graph units. */
const GRID_ORIGIN_X = 120
const GRID_ORIGIN_Y = 100

/** Per-cell step of the fallback grid, in graph units. */
const GRID_STEP_X = 180
const GRID_STEP_Y = 140

/** Which code path produced a layout application. */
export type LayoutApplicationMode = 'structural' | 'fallback'

/** Optional inputs a structural layout reads beyond the nodes themselves. */
export interface GraphLayoutOptions {
  /** Connections to lay out along; without them every mode is structure-free. */
  edges?: readonly GraphEdge[]
  /** Hierarchy reading direction, `children-below` by default. */
  direction?: HierarchyDirection
  /** Ids whose authored coordinate wins over the layout's proposal. */
  pinnedIds?: readonly string[]
}

/** A laid-out canvas plus how it was produced. */
export interface GraphLayoutApplication {
  nodes: GraphNode[]
  mode: LayoutApplicationMode
  warnings: LayoutWarning[]
  /** Versioned signature of the inputs, for discarding stale solver results. */
  signature: string
}

/**
 * Fingerprint of the coordinates a solve starts from.
 *
 * A force relaxation begins at the caller's coordinates, so they are inputs in
 * the strict sense: reshape the placement band for a wider viewport and the
 * equilibrium moves with it. Rounded to whole graph units — coarser than any
 * movement the relaxation produces, and small enough to sit in a signature
 * compared on every render.
 */
export const coordinateSignature = (nodes: readonly GraphNode[]): string =>
  nodes
    .map((node) => `${node.id.length}:${node.id}:${Math.round(node.x)},${Math.round(node.y)}`)
    .join(';')

/** Largest corpus `layout` is solved for, in nodes. */
const limitFor = (layout: GraphLayout): number =>
  layout === 'force'
    ? Math.min(FORCE_LAYOUT_NODE_LIMIT, STRUCTURAL_LAYOUT_NODE_LIMIT)
    : STRUCTURAL_LAYOUT_NODE_LIMIT

/** Layout mode → core structural kind. */
const structuralKind = (layout: GraphLayout): StructuralLayoutKind =>
  layout === 'hierarchical' ? 'hierarchical' : layout === 'circular' ? 'radial' : 'force'

/**
 * The fast index grid.
 *
 * This is deliberately NOT presented as hierarchical or force: it ignores links
 * entirely and is only used when a corpus is too large to solve, or as the
 * honest baseline the structural layouts are measured against.
 */
export const gridFallbackLayout = (nodes: readonly GraphNode[]): GraphNode[] => {
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)))
  return nodes.map((node, index) => ({
    ...node,
    x: GRID_ORIGIN_X + (index % columns) * GRID_STEP_X,
    y: GRID_ORIGIN_Y + Math.floor(index / columns) * GRID_STEP_Y,
  }))
}

/** Topology for a node set: all nodes are corpus members by definition. */
const topologyFor = (
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): LayoutTopology =>
  normalizeTopology(
    nodes.map((node) => node.id),
    edges.map((edge) => ({ from: edge.source, to: edge.target })),
  )

/** Structural coordinates for `layout`, or the fallback's when it refuses. */
const structuralResult = (
  layout: GraphLayout,
  topology: LayoutTopology,
  nodes: readonly GraphNode[],
  pins: readonly string[],
  direction: HierarchyDirection,
): StructuralLayoutResult => {
  if (layout === 'hierarchical') return hierarchicalLayout(topology, { direction })
  if (layout === 'circular') return radialLayout(topology)
  return forceLayout(topology, {
    initial: nodes.map((node) => ({ id: node.id, x: node.x, y: node.y })),
    pinnedIds: pins,
  })
}

/** Applies a layout's coordinates, keeping an authored coordinate where pinned. */
const applyPoints = (
  nodes: readonly GraphNode[],
  points: readonly LayoutPoint[],
  pinned: ReadonlySet<string>,
): GraphNode[] => {
  const byId = new Map(points.map((point) => [point.id, point]))
  return nodes.map((node) => {
    const point = byId.get(node.id)
    if (!point || pinned.has(node.id)) return { ...node }
    return { ...node, x: point.x, y: point.y }
  })
}

/**
 * Runs one layout mode over `nodes`.
 *
 * Structural modes reflow every node unless it is pinned; force starts from the
 * given coordinates (placement or authored seed positions) and relaxes them
 * within its iteration budget. Past `STRUCTURAL_LAYOUT_NODE_LIMIT` the caller
 * gets `gridFallbackLayout` and `mode: 'fallback'` — never a silent grid
 * pretending to be structure.
 */
export const applyGraphLayout = (
  nodes: readonly GraphNode[],
  layout: GraphLayout,
  options: GraphLayoutOptions = {},
): GraphLayoutApplication => {
  const direction = options.direction ?? 'children-below'
  const topology = topologyFor(nodes, options.edges ?? [])
  // Force reads the caller's coordinates as its starting point; the structural
  // modes derive everything from the topology and ignore them. A signature that
  // omitted the seeds would keep a stale equilibrium when the placement band
  // reshapes to a wider viewport (plans/152 §6.1).
  const signature = `${layoutSignature(topology, structuralKind(layout), direction)}${
    layout === 'force' ? `|${coordinateSignature(nodes)}` : ''
  }`
  const nodeIds = new Set(topology.nodeIds)
  const pins = (options.pinnedIds ?? []).filter((id) => nodeIds.has(id))

  if (nodes.length > limitFor(layout)) {
    return {
      // A force request that cannot be relaxed keeps the caller's coordinates:
      // they are the fast procedural placement the canvas already shows, not a
      // grid pretending to be a force picture. Structural modes fall back to the
      // named grid.
      nodes: layout === 'force' ? nodes.map((node) => ({ ...node })) : gridFallbackLayout(nodes),
      mode: 'fallback',
      warnings: [...topology.warnings],
      signature,
    }
  }

  const result = structuralResult(layout, topology, nodes, pins, direction)
  return {
    nodes: applyPoints(nodes, result.points, new Set(pins)),
    mode: 'structural',
    warnings: result.warnings,
    signature,
  }
}

/**
 * Positioned nodes only — the shape existing callers and tests expect.
 *
 * Prefer `applyGraphLayout` when the caller needs the mode, warnings, or
 * signature (incremental solving, fallback reporting, staleness checks).
 */
export const layoutNodes = (
  nodes: readonly GraphNode[],
  layout: GraphLayout,
  options: GraphLayoutOptions = {},
): GraphNode[] => applyGraphLayout(nodes, layout, options).nodes
