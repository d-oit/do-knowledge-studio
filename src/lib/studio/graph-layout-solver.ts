/**
 * Bounded incremental layout solving (Issue #1450).
 *
 * A force layout is a relaxation: it is only meaningful if it finishes, and it
 * is only acceptable on a large graph if it can be stopped. This module owns
 * that contract — a solver exposes an explicit `status`, advances by a bounded
 * number of iterations per `step()`, reports how much of the budget it has
 * spent, and refuses to keep working once cancelled.
 *
 * Force state is just the node coordinates, so slicing the run is exact: 12
 * iterations followed by 12 more lands where one 24-iteration run does (see
 * `graph-layout-solver.test.ts`). The view drives `step()` from an animation
 * frame, which is what keeps a large graph's first paint fast.
 */
import {
  FORCE_LAYOUT_MAX_ITERATIONS,
  FORCE_LAYOUT_NODE_LIMIT,
  STRUCTURAL_LAYOUT_NODE_LIMIT,
  layoutSignature,
  normalizeTopology,
  type HierarchyDirection,
  type LayoutTopology,
  type LayoutWarning,
  type StructuralLayoutKind,
} from 'dks-core/graph-layout'
import { forceLayout } from 'dks-core/graph-layout-coordinates'
import {
  applyGraphLayout,
  coordinateSignature,
  gridFallbackLayout,
  type LayoutApplicationMode,
} from './graph-layout-modes'
import type { GraphLayout } from './graph-snapshot'
import type { GraphEdge, GraphNode } from './types'

export { FORCE_LAYOUT_NODE_LIMIT, STRUCTURAL_LAYOUT_NODE_LIMIT } from 'dks-core/graph-layout'

/** Force iterations one `step()` performs; ~12 keeps a frame inside budget. */
export const FORCE_ITERATIONS_PER_STEP = 12

/**
 * Corpora at or below this relax in one pass instead of across frames.
 * Measured at ~100 ms for the full 120-iteration budget, which is inside one
 * interaction's tolerance; larger corpora advance per frame (plans/302).
 */
export const SYNC_LAYOUT_NODE_LIMIT = 150

/** Lifecycle of one layout solve. */
export type LayoutSolverStatus = 'running' | 'completed' | 'fallback'

/** What the canvas can render right now, plus how the solve is going. */
export interface LayoutSolverState {
  /** Positioned nodes; a superseded solver's result must never be applied. */
  nodes: GraphNode[]
  status: LayoutSolverStatus
  mode: LayoutApplicationMode
  warnings: LayoutWarning[]
  /** Versioned signature of the inputs this state was solved from. */
  signature: string
  /** Force iterations spent so far. */
  iterationsDone: number
  /** Force iterations this solve will spend, or 0 for a non-force solve. */
  iterationsTotal: number
}

/** Inputs one solve reads. */
export interface LayoutSolverInput {
  nodes: readonly GraphNode[]
  layout: GraphLayout
  edges?: readonly GraphEdge[]
  direction?: HierarchyDirection
  pinnedIds?: readonly string[]
  /** Force iterations per `step()`, clamped to at least one. */
  iterationsPerStep?: number
}

/** A cancellable layout solve. */
export interface LayoutSolver {
  /** Signature of the inputs; compare against the live signature before use. */
  readonly signature: string
  /** Current state, without advancing. */
  readonly state: LayoutSolverState
  /** Whether the solve can no longer change. */
  readonly done: boolean
  /** Whether the solve was superseded and must never write positions again. */
  readonly cancelled: boolean
  /** Advances by one bounded step and returns the new state. */
  step: () => LayoutSolverState
  /** Marks the solve superseded; every later `step()` is a no-op. */
  cancel: () => void
}

/** Structural kind for a studio layout mode. */
const structuralKind = (layout: GraphLayout): StructuralLayoutKind =>
  layout === 'hierarchical' ? 'hierarchical' : layout === 'circular' ? 'radial' : 'force'

/** Topology of a node set and its connections, normalized once per solve. */
export const solverTopology = (
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): LayoutTopology =>
  normalizeTopology(
    nodes.map((node) => node.id),
    edges.map((edge) => ({ from: edge.source, to: edge.target })),
  )

/** The hierarchy direction a mode actually reads (force and radial ignore it). */
const directionOf = (input: LayoutSolverInput): HierarchyDirection =>
  input.direction ?? 'children-below'

/**
 * Signature of everything a solve reads, so a caller can cheaply ask "is this
 * result still current?" without re-running the layout.
 */
const signatureOf = (
  topology: LayoutTopology,
  nodes: readonly GraphNode[],
  layout: GraphLayout,
  direction: HierarchyDirection,
): string => {
  const base = layoutSignature(topology, structuralKind(layout), direction)
  // Same rule as `applyGraphLayout`: a force solve starts from the caller's
  // coordinates, so a reshaped placement band (a wider viewport) is a different
  // solve, not a stale one (plans/152 §6.1).
  return layout === 'force' ? `${base}|${coordinateSignature(nodes)}` : base
}

export const graphLayoutSignature = (
  nodes: readonly GraphNode[],
  layout: GraphLayout,
  options: { edges?: readonly GraphEdge[]; direction?: HierarchyDirection } = {},
): string =>
  signatureOf(
    solverTopology(nodes, options.edges ?? []),
    nodes,
    layout,
    options.direction ?? 'children-below',
  )

/** Authored pins filtered to the ids actually present in the corpus. */
const presentPins = (nodes: readonly GraphNode[], pinnedIds: readonly string[]): string[] => {
  const nodeIds = new Set(nodes.map((node) => node.id))
  return pinnedIds.filter((id) => nodeIds.has(id))
}

/** Applies solved coordinates, keeping a pinned node where its author put it. */
const overlay = (
  nodes: readonly GraphNode[],
  solution: readonly { id: string; x: number; y: number }[],
  pinned: readonly string[],
): GraphNode[] => {
  const byId = new Map(solution.map((point) => [point.id, point]))
  const keep = new Set(pinned)
  return nodes.map((node) => {
    const point = byId.get(node.id)
    if (!point || keep.has(node.id)) return { ...node }
    return { ...node, x: point.x, y: point.y }
  })
}

/**
 * Creates a solver for one layout request.
 *
 * Hierarchical and radial solves are linear in the corpus, so they finish
 * immediately (or report `fallback` past `STRUCTURAL_LAYOUT_NODE_LIMIT`). Force
 * solves start from the given coordinates and advance `iterationsPerStep` at a
 * time up to `FORCE_LAYOUT_MAX_ITERATIONS`, so a caller can spread them over
 * frames and stop them when the user moves on.
 */
export const createLayoutSolver = (input: LayoutSolverInput): LayoutSolver => {
  const { nodes, layout } = input
  const edges = input.edges ?? []
  const pinned = presentPins(nodes, input.pinnedIds ?? [])
  const topology = solverTopology(nodes, edges)
  const direction = directionOf(input)
  // The solver's own signature is the one a caller compares against
  // `graphLayoutSignature`; deriving it twice would let the two drift.
  const signature = signatureOf(topology, nodes, layout, direction)
  const perStep = Math.max(1, Math.floor(input.iterationsPerStep ?? FORCE_ITERATIONS_PER_STEP))
  let cancelled = false

  const settled = (state: LayoutSolverState): LayoutSolver => ({
    signature,
    state,
    done: true,
    get cancelled(): boolean {
      return cancelled
    },
    step: (): LayoutSolverState => state,
    cancel: (): void => {
      cancelled = true
    },
  })

  const limit = layout === 'force' ? FORCE_LAYOUT_NODE_LIMIT : STRUCTURAL_LAYOUT_NODE_LIMIT
  if (nodes.length > limit) {
    return settled({
      // Force keeps the caller's placement when it cannot be relaxed; the
      // structural modes fall back to the named grid.
      nodes: layout === 'force' ? nodes.map((node) => ({ ...node })) : gridFallbackLayout(nodes),
      status: 'fallback',
      mode: 'fallback',
      warnings: [...topology.warnings],
      signature,
      iterationsDone: 0,
      iterationsTotal: 0,
    })
  }

  if (layout !== 'force') {
    const application = applyGraphLayout(nodes, layout, {
      edges,
      direction,
      pinnedIds: pinned,
    })
    return settled({
      nodes: application.nodes,
      status: 'completed',
      mode: application.mode,
      warnings: application.warnings,
      signature,
      iterationsDone: 0,
      iterationsTotal: 0,
    })
  }

  let iterationsDone = 0
  let current: LayoutSolverState = {
    nodes: nodes.map((node) => ({ ...node })),
    status: 'running',
    mode: 'structural',
    warnings: [...topology.warnings],
    signature,
    iterationsDone: 0,
    iterationsTotal: FORCE_LAYOUT_MAX_ITERATIONS,
  }

  const step = (): LayoutSolverState => {
    if (cancelled || current.status !== 'running') return current
    const budget = Math.min(FORCE_LAYOUT_MAX_ITERATIONS, iterationsDone + perStep)
    const result = forceLayout(topology, {
      initial: current.nodes.map((node) => ({ id: node.id, x: node.x, y: node.y })),
      pinnedIds: pinned,
      iterations: budget - iterationsDone,
    })
    iterationsDone = budget
    current = {
      nodes: overlay(current.nodes, result.points, pinned),
      status: iterationsDone >= FORCE_LAYOUT_MAX_ITERATIONS ? 'completed' : 'running',
      mode: 'structural',
      warnings: result.warnings,
      signature,
      iterationsDone,
      iterationsTotal: FORCE_LAYOUT_MAX_ITERATIONS,
    }
    return current
  }

  return {
    signature,
    get state(): LayoutSolverState {
      return current
    },
    get done(): boolean {
      return current.status !== 'running'
    },
    get cancelled(): boolean {
      return cancelled
    },
    step,
    cancel: (): void => {
      cancelled = true
    },
  }
}
