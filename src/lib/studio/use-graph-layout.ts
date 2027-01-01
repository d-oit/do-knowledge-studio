'use client'

/**
 * Bounded layout solving, driven across animation frames (Issue #1450).
 *
 * Small corpora (and every non-force mode) solve before the first paint; a large
 * force relaxation advances `FORCE_ITERATIONS_PER_STEP` per frame so the canvas
 * stays responsive and reports its own progress. Two guards keep the result
 * honest:
 *
 * - the work is keyed by a content signature, not by array identity, so a caller
 *   that rebuilds its node array on every render does not restart the solve;
 * - a commit from a superseded solve can never be read, because the returned
 *   state is only used while its key matches the current inputs. A user's edit
 *   during a relaxation therefore never gets overwritten by the old snapshot.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { HierarchyDirection } from 'dks-core/graph-layout'
import {
  createLayoutSolver,
  FORCE_LAYOUT_NODE_LIMIT,
  graphLayoutSignature,
  SYNC_LAYOUT_NODE_LIMIT,
  type LayoutSolverInput,
  type LayoutSolverState,
} from './graph-layout-solver'
import type { GraphLayout } from './graph-snapshot'
import type { GraphEdge, GraphNode } from './types'

/** One solve's inputs, as last committed to the DOM. */
type LayoutInputs = LayoutSolverInput

/** A solver result plus the key it was solved from. */
export interface LayoutCommit {
  key: string
  state: LayoutSolverState
}

/** Runs a solve to completion; bounded because every solve has a budget. */
const solveFully = (input: LayoutInputs): LayoutSolverState => {
  const solver = createLayoutSolver(input)
  while (!solver.done) solver.step()
  return solver.state
}

/**
 * The state the canvas may render.
 *
 * A commit from a superseded solve is never read — not even for the one render
 * between new inputs and the effect that starts their solve — because its
 * coordinates belong to another graph. During that render the caller sees its
 * own in-flight coordinates instead.
 */
export const visibleLayoutState = (
  commit: LayoutCommit,
  key: string,
  pending: LayoutSolverState,
): LayoutSolverState => (commit.key === key ? commit.state : pending)

/** The state shown while a solve is still in flight: the caller's coordinates. */
const pendingState = (
  nodes: readonly GraphNode[],
  signature: string,
): LayoutSolverState => ({
  nodes: nodes.map((node) => ({ ...node })),
  status: 'running',
  mode: 'structural',
  warnings: [],
  signature,
  iterationsDone: 0,
  iterationsTotal: 0,
})

/**
 * Positions `nodes` for `layout`, incrementally when the corpus is large.
 * @param nodes - Nodes to position, in the order the canvas draws them.
 * @param layout - Active layout mode.
 * @param edges - Connections between `nodes`, which carry the topology.
 * @param direction - Hierarchy reading direction (ignored by force and radial).
 * @param pinnedIds - Ids whose authored coordinate must not move.
 * @returns The current solve state; `signature` identifies its inputs.
 */
export const useGraphLayout = (
  nodes: readonly GraphNode[],
  layout: GraphLayout,
  edges: readonly GraphEdge[],
  direction: HierarchyDirection = 'children-below',
  pinnedIds: readonly string[] = [],
): LayoutSolverState => {
  const signature = useMemo(
    () => graphLayoutSignature(nodes, layout, { edges, direction }),
    [nodes, layout, edges, direction],
  )
  const pinsKey = pinnedIds.join(',')
  const key = `${signature}|${pinsKey}`
  const pending = useMemo(() => pendingState(nodes, signature), [nodes, signature])
  // Only a force relaxation over the sync limit is worth spreading over frames;
  // a corpus past the structural limit settles into the fallback immediately.
  const isSync =
    layout !== 'force' ||
    nodes.length <= SYNC_LAYOUT_NODE_LIMIT ||
    nodes.length > FORCE_LAYOUT_NODE_LIMIT

  // Latest committed inputs, so the effect re-runs on signature changes only.
  const latest = useRef<LayoutInputs>({ nodes, layout, edges, direction, pinnedIds })
  useEffect(() => {
    latest.current = { nodes, layout, edges, direction, pinnedIds }
  }, [nodes, layout, edges, direction, pinnedIds])

  // Seeded from this render's own inputs: a ref must not be read during render.
  const [commit, setCommit] = useState<LayoutCommit>(() => ({
    key,
    state: isSync
      ? solveFully({ nodes, layout, edges, direction, pinnedIds })
      : pendingState(nodes, signature),
  }))

  useEffect(() => {
    const inputs = latest.current
    if (isSync) {
      const state = solveFully(inputs)
      setCommit((previous) => (previous.key === key ? previous : { key, state }))
      return undefined
    }
    const solver = createLayoutSolver(inputs)
    let cancelled = false
    let handle = 0
    const publish = (): void => {
      if (cancelled) return
      setCommit({ key, state: solver.state })
    }
    publish()
    const frame = (): void => {
      if (cancelled) return
      solver.step()
      publish()
      if (!solver.done) handle = requestAnimationFrame(frame)
    }
    handle = requestAnimationFrame(frame)
    return () => {
      cancelled = true
      solver.cancel()
      cancelAnimationFrame(handle)
    }
  }, [isSync, key])

  return visibleLayoutState(commit, key, pending)
}
