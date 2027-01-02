import { describe, expect, it } from 'vitest'
import {
  FORCE_LAYOUT_MAX_ITERATIONS,
  LAYOUT_MARGIN_PX,
  STRUCTURAL_LAYOUT_VERSION,
  computeHierarchyLevels,
  layoutSignature,
  normalizeTopology,
  type LayoutLinkLike,
  type LayoutPoint,
} from './graph-layout.js'
import {
  forceLayout,
  hierarchicalLayout,
  radialLayout,
} from './graph-layout-coordinates.js'

/** Builds a topology from plain id/link lists, the way the studio adapter does. */
const topologyOf = (nodeIds: readonly string[], links: readonly LayoutLinkLike[] = []) =>
  normalizeTopology(nodeIds, links)

/** Point lookup by id, so assertions read as graph statements. */
const pointOf = (points: readonly LayoutPoint[], id: string): LayoutPoint => {
  const point = points.find((candidate) => candidate.id === id)
  if (!point) throw new Error(`no point for ${id}`)
  return point
}

/** Distance between two laid-out points. */
const distance = (a: LayoutPoint, b: LayoutPoint): number => Math.hypot(a.x - b.x, a.y - b.y)

/** Warning codes in the order the layout reported them. */
const codes = (warnings: ReadonlyArray<{ code: string }>): string[] =>
  warnings.map((warning) => warning.code)

/** A three-level chain: root → child → grandchild. */
const CHAIN: [string[], LayoutLinkLike[]] = [
  ['a', 'b', 'c'],
  [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ],
]

describe('normalizeTopology', () => {
  it('collapses duplicate nodes and duplicate links, reporting both', () => {
    const topology = topologyOf(['b', 'a', 'a'], [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'b' },
    ])

    expect(topology.nodeIds).toEqual(['a', 'b'])
    expect(topology.links).toEqual([{ from: 'a', to: 'b' }])
    expect(topology.warnings).toEqual([
      { code: 'duplicate-node', nodeIds: ['a'] },
      { code: 'duplicate-link', nodeIds: ['a', 'b'] },
    ])
  })

  it('drops self-links and links to ids outside the corpus, naming the strangers', () => {
    const topology = topologyOf(['a', 'b'], [
      { from: 'a', to: 'a' },
      { from: 'a', to: 'ghost' },
      { from: 'a', to: 'b' },
    ])

    expect(topology.links).toEqual([{ from: 'a', to: 'b' }])
    expect(codes(topology.warnings)).toEqual(['self-link', 'unknown-link'])
    expect(topology.warnings[1]?.nodeIds).toEqual(['ghost'])
  })

  it('reports disconnected components by the smallest id of every extra group', () => {
    const topology = topologyOf(['a', 'b', 'c', 'd', 'e'], [
      { from: 'a', to: 'b' },
      { from: 'c', to: 'd' },
    ])

    expect(topology.warnings).toEqual([{ code: 'disconnected', nodeIds: ['c', 'e'] }])
  })
})

describe('computeHierarchyLevels', () => {
  it('places a three-level parent→child→grandchild chain at increasing levels', () => {
    const hierarchy = computeHierarchyLevels(topologyOf(...CHAIN))

    expect(hierarchy.levelOf).toEqual(
      new Map([
        ['a', 0],
        ['b', 1],
        ['c', 2],
      ]),
    )
    expect(hierarchy.levels).toEqual([['a'], ['b'], ['c']])
    expect(hierarchy.depth).toBe(2)
    expect(hierarchy.warnings).toEqual([])
  })

  it('puts a multiple-parent child below every parent and says so', () => {
    const hierarchy = computeHierarchyLevels(
      topologyOf(['a', 'b', 'c'], [
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' },
      ]),
    )

    expect(hierarchy.levelOf).toEqual(
      new Map([
        ['a', 0],
        ['b', 0],
        ['c', 1],
      ]),
    )
    expect(hierarchy.warnings).toEqual([{ code: 'multi-parent', nodeIds: ['c'] }])
  })

  it('breaks a directed cycle deterministically and reports it', () => {
    const links: LayoutLinkLike[] = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ]
    const forwards = computeHierarchyLevels(topologyOf(['a', 'b', 'c'], links))
    const reversed = computeHierarchyLevels(topologyOf(['c', 'b', 'a'], [...links].reverse()))

    expect(forwards.warnings).toEqual([{ code: 'cycle', nodeIds: ['a', 'b', 'c'] }])
    // Broken at the smallest id: 'a' becomes the root of the remaining path.
    expect(forwards.levelOf).toEqual(
      new Map([
        ['a', 0],
        ['b', 1],
        ['c', 2],
      ]),
    )
    // Insertion order must not change the result.
    expect(reversed.levelOf).toEqual(forwards.levelOf)
    expect(reversed.levels).toEqual(forwards.levels)
  })

  it('levels two disconnected chains independently', () => {
    const hierarchy = computeHierarchyLevels(
      topologyOf(['a', 'b', 'c', 'd'], [
        { from: 'a', to: 'b' },
        { from: 'c', to: 'd' },
      ]),
    )

    expect(hierarchy.levelOf).toEqual(
      new Map([
        ['a', 0],
        ['b', 1],
        ['c', 0],
        ['d', 1],
      ]),
    )
    expect(hierarchy.componentOf).toEqual(
      new Map([
        ['a', 0],
        ['b', 0],
        ['c', 1],
        ['d', 1],
      ]),
    )
  })
})

describe('hierarchicalLayout', () => {
  it('draws the chain downward from the root', () => {
    const { points } = hierarchicalLayout(topologyOf(...CHAIN), { direction: 'children-below' })
    const [a, b, c] = [pointOf(points, 'a'), pointOf(points, 'b'), pointOf(points, 'c')]

    expect(a.y).toBeLessThan(b.y)
    expect(b.y).toBeLessThan(c.y)
  })

  it('reverses the reading direction without reordering rows horizontally', () => {
    const below = hierarchicalLayout(topologyOf(...CHAIN), { direction: 'children-below' })
    const above = hierarchicalLayout(topologyOf(...CHAIN), { direction: 'children-above' })
    const belowY = below.points.map((point) => point.y)
    const aboveY = above.points.map((point) => point.y)

    // The same three levels, mirrored: the root is the bottom row instead of the top.
    expect(pointOf(above.points, 'a').y).toBeGreaterThan(pointOf(above.points, 'b').y)
    expect(pointOf(above.points, 'b').y).toBeGreaterThan(pointOf(above.points, 'c').y)
    expect(aboveY).not.toEqual(belowY)
    expect(aboveY.slice().sort((l, r) => l - r)).toEqual(belowY.slice().sort((l, r) => l - r))
    // Horizontal assignment is unaffected by the vertical reading direction.
    expect(above.points.map((point) => point.x)).toEqual(below.points.map((point) => point.x))
  })

  it('sits siblings of one parent on one row, spread apart', () => {
    const { points } = hierarchicalLayout(
      topologyOf(['a', 'b', 'c'], [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
      ]),
    )
    const b = pointOf(points, 'b')
    const c = pointOf(points, 'c')

    expect(b.y).toBe(c.y)
    expect(Math.abs(b.x - c.x)).toBeGreaterThan(0)
  })

  it('keeps disconnected components in separate horizontal blocks', () => {
    const { points } = hierarchicalLayout(
      topologyOf(['a', 'b', 'c', 'd'], [
        { from: 'a', to: 'b' },
        { from: 'c', to: 'd' },
      ]),
    )
    const firstBlock = points.filter((point) => point.id === 'a' || point.id === 'b')
    const secondBlock = points.filter((point) => point.id === 'c' || point.id === 'd')

    expect(Math.max(...secondBlock.map((point) => point.x))).toBeGreaterThanOrEqual(
      Math.min(...firstBlock.map((point) => point.x)),
    )
    expect(Math.min(...secondBlock.map((point) => point.x))).toBeGreaterThan(
      Math.max(...firstBlock.map((point) => point.x)),
    )
  })

  it('produces equivalent coordinates for isomorphic graphs inserted in opposite order', () => {
    const forwards = hierarchicalLayout(
      topologyOf(['a', 'b', 'c', 'd'], [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'd' },
      ]),
      { direction: 'children-below' },
    )
    const backwards = hierarchicalLayout(
      topologyOf(['d', 'c', 'b', 'a'], [
        { from: 'a', to: 'd' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'b' },
      ]),
      { direction: 'children-below' },
    )

    expect(backwards.points).toEqual(forwards.points)
    expect(backwards.levels).toEqual(forwards.levels)
  })

  it('never places a node outside the positive canvas', () => {
    const { points } = hierarchicalLayout(
      topologyOf(['a', 'b', 'c', 'd', 'e'], [
        { from: 'a', to: 'b' },
        { from: 'c', to: 'd' },
      ]),
    )

    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(0)
      expect(point.y).toBeGreaterThanOrEqual(0)
    }
    expect(Math.min(...points.map((point) => point.x))).toBeCloseTo(LAYOUT_MARGIN_PX, 6)
    expect(Math.min(...points.map((point) => point.y))).toBeCloseTo(LAYOUT_MARGIN_PX, 6)
  })
})

describe('radialLayout', () => {
  it('puts deeper levels further from the centre', () => {
    const { points } = radialLayout(topologyOf(...CHAIN))
    const distances = points.map((point) => distance(point, { id: '', x: 0, y: 0 }))

    expect(pointOf(points, 'a')).toBeDefined()
    expect(distances).toHaveLength(3)
    expect(distance(pointOf(points, 'b'), pointOf(points, 'a'))).toBeGreaterThan(0)
    expect(distance(pointOf(points, 'c'), pointOf(points, 'a'))).toBeGreaterThan(
      distance(pointOf(points, 'b'), pointOf(points, 'a')),
    )
  })

  it('spreads a corpus without links into a sunflower instead of one overlap', () => {
    const ids = Array.from({ length: 24 }, (_, index) => `n${String(index).padStart(2, '0')}`)
    const { points, warnings } = radialLayout(topologyOf(ids))

    expect(points).toHaveLength(ids.length)
    expect(warnings[0]).toEqual({ code: 'disconnected', nodeIds: ids.slice(1) })
    for (const point of points) {
      expect(Number.isFinite(point.x)).toBe(true)
      expect(Number.isFinite(point.y)).toBe(true)
    }
    const unique = new Set(points.map((point) => `${point.x.toFixed(3)}:${point.y.toFixed(3)}`))
    expect(unique.size).toBe(ids.length)
  })
})

describe('forceLayout', () => {
  const initial = (ids: readonly string[], gap: number): LayoutPoint[] =>
    ids.map((id, index) => ({ id, x: index * gap, y: index * gap }))

  it('pulls a linked pair together while leaving an unlinked pair apart', () => {
    const ids = ['a', 'b', 'c']
    const start = initial(ids, 600)
    const linked = forceLayout(topologyOf(ids, [{ from: 'a', to: 'b' }]), {
      initial: start,
      iterations: 30,
    })
    const spread = forceLayout(topologyOf(ids), { initial: start, iterations: 30 })

    expect(distance(pointOf(linked.points, 'a'), pointOf(linked.points, 'b'))).toBeLessThan(
      distance(pointOf(linked.points, 'a'), pointOf(linked.points, 'c')),
    )
    expect(spread.points).not.toEqual(linked.points)
  })

  it('responds to a topology change instead of reusing one fixed picture', () => {
    const ids = ['a', 'b', 'c', 'd']
    const start = initial(ids, 400)
    const chain = forceLayout(topologyOf(ids, [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ]), { initial: start, iterations: 40 })
    const star = forceLayout(topologyOf(ids, [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'c' },
      { from: 'a', to: 'd' },
    ]), { initial: start, iterations: 40 })

    expect(star.points).not.toEqual(chain.points)
  })

  it('is deterministic and independent of node and link insertion order', () => {
    const links: LayoutLinkLike[] = [
      { from: 'a', to: 'b' },
      { from: 'c', to: 'd' },
      { from: 'b', to: 'd' },
    ]
    const start = initial(['a', 'b', 'c', 'd'], 300)
    const forwards = forceLayout(topologyOf(['a', 'b', 'c', 'd'], links), {
      initial: start,
      iterations: 25,
    })
    const backwards = forceLayout(topologyOf(['d', 'c', 'b', 'a'], [...links].reverse()), {
      initial: start,
      iterations: 25,
    })

    expect(backwards.points).toEqual(forwards.points)
  })

  it('caps the iteration budget it is asked for', () => {
    const topology = topologyOf(['a', 'b'], [{ from: 'a', to: 'b' }])

    expect(forceLayout(topology, { iterations: 5 }).iterations).toBe(5)
    expect(forceLayout(topology, { iterations: 10_000 }).iterations).toBe(
      FORCE_LAYOUT_MAX_ITERATIONS,
    )
    expect(forceLayout(topology, { iterations: 0 }).points).toHaveLength(2)
  })

  it('leaves a pinned authored coordinate exactly where its author put it', () => {
    const pinned = { id: 'a', x: 37, y: 41 }
    const result = forceLayout(topologyOf(['a', 'b', 'c'], [{ from: 'a', to: 'b' }]), {
      initial: [pinned, { id: 'b', x: 900, y: 900 }, { id: 'c', x: 500, y: 900 }],
      pinnedIds: ['a'],
      iterations: 30,
    })

    expect(pointOf(result.points, 'a')).toEqual(pinned)
  })

  it('pushes a movable neighbour out of a pinned node, whichever id sorts first', () => {
    // `a` is pinned and sorts before `b`: the pair must still be relaxed, or `b`
    // would stay stacked inside a node that can never move away from it.
    const result = forceLayout(topologyOf(['a', 'b']), {
      initial: [
        { id: 'a', x: 200, y: 200 },
        { id: 'b', x: 210, y: 200 },
      ],
      pinnedIds: ['a'],
      iterations: 4,
    })

    expect(pointOf(result.points, 'a')).toEqual({ id: 'a', x: 200, y: 200 })
    expect(pointOf(result.points, 'b').x).toBeGreaterThan(210)
  })
})

describe('layoutSignature', () => {
  it('is versioned, order-independent, and changes when the topology does', () => {
    const forwards = layoutSignature(
      topologyOf(['a', 'b'], [{ from: 'a', to: 'b' }]),
      'hierarchical',
      'children-below',
    )
    const backwards = layoutSignature(
      topologyOf(['b', 'a'], [{ from: 'a', to: 'b' }]),
      'hierarchical',
      'children-below',
    )

    expect(forwards.startsWith(`${STRUCTURAL_LAYOUT_VERSION}|`)).toBe(true)
    expect(backwards).toBe(forwards)
    expect(layoutSignature(topologyOf(['a', 'b']), 'hierarchical', 'children-below')).not.toBe(
      forwards,
    )
    expect(layoutSignature(topologyOf(['a', 'b'], [{ from: 'a', to: 'b' }]), 'force')).not.toBe(
      forwards,
    )
    expect(
      layoutSignature(
        topologyOf(['a', 'b'], [{ from: 'a', to: 'b' }]),
        'hierarchical',
        'children-above',
      ),
    ).not.toBe(forwards)
  })

  it('cannot be shared by two different id sets', () => {
    // `join(',')` encoded the single id `a,b` exactly like the ids `a` and `b`,
    // so a solve for one graph could be read as current for the other.
    const single = layoutSignature(topologyOf(['a,b']), 'hierarchical', 'children-below')
    const pair = layoutSignature(topologyOf(['a', 'b']), 'hierarchical', 'children-below')

    expect(single).not.toBe(pair)
  })
})
