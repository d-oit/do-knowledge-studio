import { describe, expect, it } from 'vitest'
import {
  applyGraphLayout,
  gridFallbackLayout,
  layoutNodes,
  STRUCTURAL_LAYOUT_NODE_LIMIT,
} from './graph-layout-modes'
import type { GraphEdge, GraphNode } from './types'

/** A node at a coordinate; only the layout inputs matter here. */
const node = (id: string, x = 0, y = 0): GraphNode => ({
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

/** Coordinate of a laid-out node. */
const at = (nodes: readonly GraphNode[], id: string): GraphNode => {
  const found = nodes.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no node ${id}`)
  return found
}

/** Coordinates keyed by id, so node order in the result cannot hide a change. */
const positionsById = (nodes: readonly GraphNode[]): Map<string, string> =>
  new Map(nodes.map((placed) => [placed.id, `${placed.x.toFixed(3)},${placed.y.toFixed(3)}`]))

/** A three-level chain: root → child → grandchild. */
const CHAIN_NODES = [node('a'), node('b'), node('c')]
const CHAIN_EDGES = [edge('a', 'b'), edge('b', 'c')]

describe('applyGraphLayout hierarchical mode', () => {
  it('places a three-level chain at increasing structural levels', () => {
    const result = applyGraphLayout(CHAIN_NODES, 'hierarchical', { edges: CHAIN_EDGES })

    expect(result.mode).toBe('structural')
    expect(at(result.nodes, 'a').y).toBeLessThan(at(result.nodes, 'b').y)
    expect(at(result.nodes, 'b').y).toBeLessThan(at(result.nodes, 'c').y)
  })

  it('reverses the flow direction instead of only renaming the grid', () => {
    const below = applyGraphLayout(CHAIN_NODES, 'hierarchical', {
      edges: CHAIN_EDGES,
      direction: 'children-below',
    })
    const above = applyGraphLayout(CHAIN_NODES, 'hierarchical', {
      edges: CHAIN_EDGES,
      direction: 'children-above',
    })

    expect(at(above.nodes, 'a').y).toBeGreaterThan(at(above.nodes, 'b').y)
    expect(at(above.nodes, 'b').y).toBeGreaterThan(at(above.nodes, 'c').y)
    // Same horizontal assignment: only the reading direction changed.
    expect(above.nodes.map((placed) => placed.x)).toEqual(
      below.nodes.map((placed) => placed.x),
    )
  })

  it('keeps labels and ids untouched while moving coordinates', () => {
    const result = applyGraphLayout(CHAIN_NODES, 'hierarchical', { edges: CHAIN_EDGES })

    expect(result.nodes.map((placed) => placed.id)).toEqual(['a', 'b', 'c'])
    expect(result.nodes.map((placed) => placed.label)).toEqual(['a', 'b', 'c'])
    expect(result.nodes.every((placed) => placed.type === 'concept')).toBe(true)
  })
})

describe('applyGraphLayout force mode', () => {
  const spread = [node('a', 100, 100), node('b', 700, 100), node('c', 700, 400)]

  it('responds to a topology change', () => {
    const linked = applyGraphLayout(spread, 'force', { edges: [edge('a', 'b')] })
    const unlinked = applyGraphLayout(spread, 'force', { edges: [] })
    const gap = (nodes: readonly GraphNode[]): number => {
      const a = at(nodes, 'a')
      const b = at(nodes, 'b')
      return Math.hypot(a.x - b.x, a.y - b.y)
    }

    expect(gap(linked.nodes)).toBeLessThan(gap(unlinked.nodes))
    expect(linked.nodes).not.toEqual(unlinked.nodes)
  })

  it('keeps an authored pin exactly where its author put it', () => {
    const authored = [node('a', 37, 41), node('b', 700, 400)]
    const result = applyGraphLayout(authored, 'force', {
      edges: [edge('a', 'b')],
      pinnedIds: ['a'],
    })

    expect({ x: at(result.nodes, 'a').x, y: at(result.nodes, 'a').y }).toEqual({ x: 37, y: 41 })
  })
})

describe('applyGraphLayout fallback', () => {
  it('falls back to the named grid past the structural limit and says so', () => {
    const corpus = Array.from({ length: STRUCTURAL_LAYOUT_NODE_LIMIT + 1 }, (_, index) =>
      node(`n${String(index).padStart(5, '0')}`, index, index),
    )
    const result = applyGraphLayout(corpus, 'hierarchical', {
      edges: [edge('n00000', 'n00001')],
    })

    expect(result.mode).toBe('fallback')
    expect(result.nodes).toEqual(gridFallbackLayout(corpus))
    // The fallback is a grid, not structure: it must not look like the layout
    // the mode promises.
    expect(result.nodes).not.toEqual(
      applyGraphLayout(corpus.slice(0, 3), 'hierarchical', { edges: [] }).nodes,
    )
  })

  it('solves a corpus at the limit structurally', () => {
    const corpus = Array.from({ length: STRUCTURAL_LAYOUT_NODE_LIMIT }, (_, index) =>
      node(`n${String(index).padStart(5, '0')}`, index, index),
    )
    const result = applyGraphLayout(corpus, 'circular', { edges: [] })

    expect(result.mode).toBe('structural')
  })
})

describe('applyGraphLayout signature', () => {
  it('is stable for an isomorphic graph and changes with the topology', () => {
    const forwards = applyGraphLayout(CHAIN_NODES, 'hierarchical', { edges: CHAIN_EDGES })
    const backwards = applyGraphLayout([...CHAIN_NODES].reverse(), 'hierarchical', {
      edges: [...CHAIN_EDGES].reverse(),
    })
    const changed = applyGraphLayout(CHAIN_NODES, 'hierarchical', {
      edges: [edge('a', 'b')],
    })

    expect(backwards.signature).toBe(forwards.signature)
    expect(positionsById(backwards.nodes)).toEqual(positionsById(forwards.nodes))
    expect(changed.signature).not.toBe(forwards.signature)
  })
})

describe('applyGraphLayout force signature', () => {
  it('changes when only the starting coordinates change', () => {
    const narrow = [node('a', 100, 100), node('b', 300, 100), node('c', 500, 100)]
    const reshaped = [node('a', 100, 100), node('b', 700, 140), node('c', 1300, 180)]

    const before = applyGraphLayout(narrow, 'force', { edges: CHAIN_EDGES })
    const after = applyGraphLayout(reshaped, 'force', { edges: CHAIN_EDGES })

    // A force relaxation starts where the caller put the nodes, so a reshaped
    // placement band (a wider viewport) is a different solve, not a stale one.
    expect(after.signature).not.toBe(before.signature)
  })

  it('is stable when the same coordinates arrive in a rebuilt array', () => {
    const nodes = [node('a', 100, 100), node('b', 300, 100), node('c', 500, 100)]

    expect(applyGraphLayout([...nodes], 'force', { edges: CHAIN_EDGES }).signature).toBe(
      applyGraphLayout(nodes, 'force', { edges: CHAIN_EDGES }).signature,
    )
  })
})

describe('applyGraphLayout force mode framing', () => {
  /** A grid of coordinates filling a rectangle of the given aspect. */
  const bandOf = (count: number, columns: number, gap: number): GraphNode[] =>
    Array.from({ length: count }, (_, index) =>
      node(
        `n${String(index).padStart(2, '0')}`,
        (index % columns) * gap,
        Math.floor(index / columns) * gap,
      ),
    )

  /** Width ÷ height of the bounding box of a laid-out node set. */
  const boundingAspect = (nodes: readonly GraphNode[]): number => {
    const xs = nodes.map((placed) => placed.x)
    const ys = nodes.map((placed) => placed.y)
    const width = Math.max(...xs) - Math.min(...xs)
    const height = Math.max(...ys) - Math.min(...ys)
    return height > 0 ? width / height : 0
  }

  it('keeps the shape of the band it relaxes, so a wider viewport stays wider', () => {
    const count = 60
    const gap = 140
    const narrow = applyGraphLayout(bandOf(count, 6, gap), 'force', {}).nodes
    const wide = applyGraphLayout(bandOf(count, 30, gap), 'force', {}).nodes

    // Repulsion only pushes pairs closer than the sibling gap apart, so a band
    // that already spaces its nodes that far keeps its silhouette: the canvas
    // aspect follows the viewport (plans/152 §6.1).
    expect(boundingAspect(wide)).toBeGreaterThan(boundingAspect(narrow) * 2)
  })
})

describe('layoutNodes', () => {
  it('still returns positioned nodes for callers that need no metadata', () => {
    const nodes = layoutNodes(CHAIN_NODES, 'hierarchical', { edges: CHAIN_EDGES })

    expect(nodes).toHaveLength(CHAIN_NODES.length)
    expect(nodes.map((placed) => placed.id)).toEqual(['a', 'b', 'c'])
    expect(at(nodes, 'a').y).not.toBe(at(nodes, 'b').y)
  })
})
