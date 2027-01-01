import { describe, expect, it } from 'vitest'
import { FORCE_LAYOUT_MAX_ITERATIONS } from 'dks-core/graph-layout'
import { forceLayout } from 'dks-core/graph-layout-coordinates'
import {
  FORCE_ITERATIONS_PER_STEP,
  FORCE_LAYOUT_NODE_LIMIT,
  STRUCTURAL_LAYOUT_NODE_LIMIT,
  createLayoutSolver,
  graphLayoutSignature,
  solverTopology,
} from './graph-layout-solver'
import { gridFallbackLayout } from './graph-layout-modes'
import type { GraphEdge, GraphNode } from './types'

/** A node at a coordinate; only layout inputs matter here. */
const node = (id: string, x: number, y: number): GraphNode => ({
  id,
  label: id,
  type: 'concept',
  x,
  y,
})

/** A connection between two node ids. */
const edge = (source: string, target: string): GraphEdge => ({
  id: `${source}->${target}`,
  source,
  target,
  relation: 'relates to',
})

/** Six spread nodes, so the relaxation has room to move something. */
const SPREAD: GraphNode[] = Array.from({ length: 6 }, (_, index) =>
  node(`n${index}`, 100 + index * 260, 100 + (index % 2) * 220),
)

/** A chain across the spread nodes. */
const CHAIN_EDGES: GraphEdge[] = SPREAD.slice(1).map((current, index) => {
  const previous = SPREAD[index]
  return edge(previous?.id ?? 'n0', current.id)
})

/** Runs a solver to completion, refusing to loop forever on a wedged solve. */
const drain = (solver: ReturnType<typeof createLayoutSolver>): void => {
  for (let guard = 0; !solver.done && guard < 1_000; guard += 1) solver.step()
}

describe('createLayoutSolver force mode', () => {
  it('starts from the given coordinates and advances in bounded steps', () => {
    const solver = createLayoutSolver({
      nodes: SPREAD,
      layout: 'force',
      edges: CHAIN_EDGES,
      iterationsPerStep: 7,
    })

    expect(solver.state.status).toBe('running')
    expect(solver.state.iterationsDone).toBe(0)
    expect(solver.state.nodes).toEqual(SPREAD.map((placed) => ({ ...placed })))

    const first = solver.step()
    expect(first.status).toBe('running')
    expect(first.iterationsDone).toBe(7)
    expect(first.iterationsTotal).toBe(FORCE_LAYOUT_MAX_ITERATIONS)
  })

  it('completes at the bounded iteration budget and then stops moving', () => {
    // 7 does not divide the budget: an uncapped step budget would overshoot it.
    const solver = createLayoutSolver({
      nodes: SPREAD,
      layout: 'force',
      edges: CHAIN_EDGES,
      iterationsPerStep: 7,
    })
    drain(solver)

    expect(solver.state.status).toBe('completed')
    expect(solver.state.iterationsDone).toBe(FORCE_LAYOUT_MAX_ITERATIONS)
    const settled = solver.state.nodes
    expect(solver.step().nodes).toEqual(settled)
  })

  it('lands where one continuous run of the same budget does', () => {
    const sliced = createLayoutSolver({
      nodes: SPREAD,
      layout: 'force',
      edges: CHAIN_EDGES,
      iterationsPerStep: 12,
    })
    sliced.step()
    const afterTwoSlices = sliced.step().nodes
    const oneShot = forceLayout(solverTopology(SPREAD, CHAIN_EDGES), {
      initial: SPREAD.map((placed) => ({ id: placed.id, x: placed.x, y: placed.y })),
      iterations: 24,
    })

    expect(afterTwoSlices).toHaveLength(oneShot.points.length)
    for (const point of oneShot.points) {
      const placed = afterTwoSlices.find((candidate) => candidate.id === point.id)
      expect(placed?.x).toBeCloseTo(point.x, 6)
      expect(placed?.y).toBeCloseTo(point.y, 6)
    }
  })

  it('keeps an authored pin in place across every step', () => {
    const pinned = node('n0', 37, 41)
    const solver = createLayoutSolver({
      nodes: [pinned, ...SPREAD.slice(1)],
      layout: 'force',
      edges: CHAIN_EDGES,
      pinnedIds: ['n0'],
      iterationsPerStep: 20,
    })
    drain(solver)

    const placed = solver.state.nodes.find((candidate) => candidate.id === 'n0')
    expect({ x: placed?.x, y: placed?.y }).toEqual({ x: 37, y: 41 })
  })
})

describe('createLayoutSolver cancellation', () => {
  it('stops advancing once cancelled', () => {
    const solver = createLayoutSolver({
      nodes: SPREAD,
      layout: 'force',
      edges: CHAIN_EDGES,
      iterationsPerStep: 9,
    })
    const before = solver.step()
    solver.cancel()
    const after = solver.step()

    expect(solver.cancelled).toBe(true)
    expect(after.nodes).toEqual(before.nodes)
    expect(after.iterationsDone).toBe(before.iterationsDone)
    expect(after.status).toBe('running')
  })

  it('clamps a step larger than the whole budget instead of overshooting it', () => {
    const solver = createLayoutSolver({
      nodes: SPREAD,
      layout: 'force',
      edges: CHAIN_EDGES,
      iterationsPerStep: 1_000,
    })
    drain(solver)

    // The budget is a named constant, so the amount of work left is known up front
    // however large a single step asks to be.
    expect(solver.state.iterationsDone).toBe(FORCE_LAYOUT_MAX_ITERATIONS)
    expect(solver.state.status).toBe('completed')
  })

  it('needs no more steps than the named per-step budget implies', () => {
    const solver = createLayoutSolver({ nodes: SPREAD, layout: 'force', edges: CHAIN_EDGES })
    let steps = 0
    while (!solver.done && steps < 1_000) {
      solver.step()
      steps += 1
    }

    expect(steps).toBe(Math.ceil(FORCE_LAYOUT_MAX_ITERATIONS / FORCE_ITERATIONS_PER_STEP))
  })
})

describe('createLayoutSolver non-force modes', () => {
  it('solves a hierarchy immediately and says it is complete', () => {
    const solver = createLayoutSolver({ nodes: SPREAD, layout: 'hierarchical', edges: CHAIN_EDGES })

    expect(solver.done).toBe(true)
    expect(solver.state.status).toBe('completed')
    expect(solver.state.mode).toBe('structural')
    expect(solver.step()).toEqual(solver.state)
  })

  it('keeps the caller placement for a force request it cannot relax', () => {
    const corpus = Array.from({ length: FORCE_LAYOUT_NODE_LIMIT + 1 }, (_, index) =>
      node(`n${String(index).padStart(5, '0')}`, index, index * 2),
    )
    const solver = createLayoutSolver({ nodes: corpus, layout: 'force', edges: [] })

    expect(solver.state.status).toBe('fallback')
    expect(solver.state.mode).toBe('fallback')
    // Not a grid: the procedural placement the canvas already shows.
    expect(solver.state.nodes).toEqual(corpus.map((placed) => ({ ...placed })))
    expect(solver.state.nodes).not.toEqual(gridFallbackLayout(corpus))
    expect(solver.done).toBe(true)
  })

  it('reports the named grid fallback past the structural limit', () => {
    const corpus = Array.from({ length: STRUCTURAL_LAYOUT_NODE_LIMIT + 1 }, (_, index) =>
      node(`n${String(index).padStart(5, '0')}`, index, index),
    )
    const solver = createLayoutSolver({ nodes: corpus, layout: 'hierarchical', edges: [] })

    expect(solver.state.status).toBe('fallback')
    expect(solver.state.mode).toBe('fallback')
    expect(solver.state.nodes).toEqual(gridFallbackLayout(corpus))
    expect(solver.done).toBe(true)
  })
})

describe('graphLayoutSignature', () => {
  it('matches the signature of the solver it describes', () => {
    const signature = graphLayoutSignature(SPREAD, 'hierarchical', {
      edges: CHAIN_EDGES,
      direction: 'children-above',
    })
    const solver = createLayoutSolver({
      nodes: SPREAD,
      layout: 'hierarchical',
      edges: CHAIN_EDGES,
      direction: 'children-above',
    })

    expect(solver.signature).toBe(signature)
    expect(
      graphLayoutSignature(SPREAD, 'hierarchical', { edges: [], direction: 'children-above' }),
    ).not.toBe(signature)
  })
})
