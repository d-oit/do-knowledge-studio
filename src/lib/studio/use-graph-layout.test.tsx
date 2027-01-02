import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

/** Solves started in this file, counted across every test. */
const solverCalls = vi.hoisted(() => ({ total: 0 }))

// A restart is invisible in `result.current.signature`: that value is derived
// from the inputs, so it is identical whether the solve ran again or was reused.
// Counting the solver itself is what makes "does not restart" observable.
vi.mock('./graph-layout-solver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./graph-layout-solver')>()
  return {
    ...actual,
    createLayoutSolver: (...args: Parameters<typeof actual.createLayoutSolver>) => {
      solverCalls.total += 1
      return actual.createLayoutSolver(...args)
    },
  }
})

import { SYNC_LAYOUT_NODE_LIMIT } from './graph-layout-solver'
import { graphLayoutSignature } from './graph-layout-solver'
import { useGraphLayout, visibleLayoutState, type LayoutCommit } from './use-graph-layout'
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

/** A chain of `total` nodes at spread coordinates. */
const chain = (total: number): GraphNode[] =>
  Array.from({ length: total }, (_, index) => node(`n${String(index).padStart(4, '0')}`, 100 + index * 40, 100 + (index % 3) * 60))

/** Connections along a chain of `nodes`. */
const chainEdges = (nodes: readonly GraphNode[]): GraphEdge[] =>
  nodes.slice(1).map((current, index) => edge(nodes[index]?.id ?? '', current.id))

describe('useGraphLayout', () => {
  it('solves a small hierarchy before the first paint', () => {
    const nodes = [node('a', 0, 0), node('b', 0, 0), node('c', 0, 0)]
    const edges = [edge('a', 'b'), edge('b', 'c')]
    const { result } = renderHook(() => useGraphLayout(nodes, 'hierarchical', edges))

    expect(result.current.status).toBe('completed')
    const yOf = (id: string): number =>
      result.current.nodes.find((candidate) => candidate.id === id)?.y ?? Number.NaN
    expect(yOf('a')).toBeLessThan(yOf('b'))
    expect(yOf('b')).toBeLessThan(yOf('c'))
  })

  it('relaxes a large force layout across frames until it completes', async () => {
    const nodes = chain(SYNC_LAYOUT_NODE_LIMIT + 20)
    const edges = chainEdges(nodes)
    const { result } = renderHook(() => useGraphLayout(nodes, 'force', edges))

    expect(result.current.status).toBe('running')
    await waitFor(() => {
      expect(result.current.status).toBe('completed')
    })
    expect(result.current.nodes).toHaveLength(nodes.length)
  })

  it('does not restart the solve when a caller rebuilds an identical array', () => {
    const nodes = chain(SYNC_LAYOUT_NODE_LIMIT + 20)
    const edges = chainEdges(nodes)
    const { result, rerender } = renderHook(() =>
      // New arrays, same content on every render.
      useGraphLayout([...nodes], 'force', [...edges]),
    )
    const signature = result.current.signature
    const solves = solverCalls.total

    act(() => {
      rerender()
      rerender()
    })

    expect(result.current.signature).toBe(signature)
    // The signature is content-derived, so it proves nothing about a restart.
    // No second solve may have started for an unchanged array.
    expect(solverCalls.total).toBe(solves)
  })

  it('re-solves a force layout when the same nodes arrive reshaped', () => {
    const narrow = chain(4)
    const reshaped = narrow.map((placed) => ({ ...placed, x: placed.x * 4 }))
    const { result, rerender } = renderHook(
      ({ nodes }: { nodes: GraphNode[] }) => useGraphLayout(nodes, 'force', []),
      { initialProps: { nodes: narrow } },
    )
    const signature = result.current.signature

    act(() => {
      rerender({ nodes: reshaped })
    })

    // The placement band reshapes with the viewport, so the coordinates a force
    // relaxation starts from are inputs: a reshaped band must not keep the old
    // equilibrium on screen (plans/152 §6.1).
    expect(result.current.signature).not.toBe(signature)
    expect(result.current.signature).toBe(graphLayoutSignature(reshaped, 'force', { edges: [] }))
  })

  it('reports the new inputs when they change mid-solve, then settles on them', async () => {
    const slowNodes = chain(SYNC_LAYOUT_NODE_LIMIT + 40)
    const slowEdges = chainEdges(slowNodes)
    const nextNodes = [node('x', 5, 5), node('y', 5, 5), node('z', 5, 5)]
    const nextEdges = [edge('x', 'y'), edge('y', 'z')]

    const { result, rerender } = renderHook(
      ({ nodes, edges }: { nodes: GraphNode[]; edges: GraphEdge[] }) =>
        useGraphLayout(nodes, nodes.length > 3 ? 'force' : 'hierarchical', edges),
      { initialProps: { nodes: slowNodes, edges: slowEdges } },
    )
    expect(result.current.status).toBe('running')

    act(() => {
      rerender({ nodes: nextNodes, edges: nextEdges })
    })
    await waitFor(() => {
      expect(result.current.signature).toBe(
        graphLayoutSignature(nextNodes, 'hierarchical', { edges: nextEdges }),
      )
    })

    // Let any frame the first solve had in flight arrive, then prove the state
    // is still the second solve's.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
    })
    expect(result.current.status).toBe('completed')
    expect(result.current.nodes.map((placed) => placed.id)).toEqual(['x', 'y', 'z'])
    expect(result.current.nodes.find((placed) => placed.id === 'x')?.y).toBeLessThan(
      result.current.nodes.find((placed) => placed.id === 'y')?.y ?? Number.NaN,
    )
  })
})

describe('visibleLayoutState', () => {
  /** A completed solve for one key, standing in for a superseded commit. */
  const commitFor = (key: string, ids: string[]): LayoutCommit => ({
    key,
    state: {
      nodes: ids.map((id) => node(id, 1, 2)),
      status: 'completed',
      mode: 'structural',
      warnings: [],
      signature: key,
      iterationsDone: 0,
      iterationsTotal: 0,
    },
  })

  it('ignores a commit solved from other inputs', () => {
    const stale = commitFor('a-graph', ['a'])
    const pending = commitFor('b-graph', ['b']).state

    expect(visibleLayoutState(stale, 'b-graph', pending)).toBe(pending)
  })

  it('uses the commit solved from exactly these inputs', () => {
    const current = commitFor('a-graph', ['a'])
    const pending = commitFor('a-graph', ['a']).state

    expect(visibleLayoutState(current, 'a-graph', pending)).toBe(current.state)
  })
})
