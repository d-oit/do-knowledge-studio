/**
 * Coordinates for the topology-aware layouts (Issue #1450).
 *
 * Semantics — normalization, levels, signature — live in `graph-layout.ts`;
 * this module turns a topology into graph coordinates. All three modes are pure,
 * deterministic and bounded, and are meant to be called through the studio's
 * solver so a large relaxation can be sliced across frames.
 */
import {
  COMPONENT_GAP_PX,
  FORCE_LAYOUT_MAX_ITERATIONS,
  FORCE_MAX_STEP_PX,
  FORCE_SPRING_STRENGTH,
  LAYOUT_MARGIN_PX,
  LEVEL_GAP_PX,
  SIBLING_GAP_PX,
  compareIds,
  computeHierarchyLevels,
  topologyComponents,
  type HierarchyDirection,
  type HierarchyLevels,
  type LayoutPoint,
  type LayoutTopology,
  type LayoutWarning,
} from './graph-layout.js'

/** Output shared by every structural layout. */
export interface StructuralLayoutResult {
  /** One point per corpus node, sorted by id. */
  points: LayoutPoint[]
  /** Id → hierarchy level (radial ring base / force seed band). */
  levels: ReadonlyMap<string, number>
  warnings: LayoutWarning[]
}

/** Transposes every point so the bounding box starts at `LAYOUT_MARGIN_PX`. */
const normalizeOrigin = (points: readonly LayoutPoint[]): LayoutPoint[] => {
  if (points.length === 0) return []
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
  }
  const shiftX = LAYOUT_MARGIN_PX - minX
  const shiftY = LAYOUT_MARGIN_PX - minY
  return points.map((point) => ({ id: point.id, x: point.x + shiftX, y: point.y + shiftY }))
}

/** Options shared by the coordinate-producing layouts. */
export interface StructuralLayoutOptions {
  levelGap?: number
  siblingGap?: number
  componentGap?: number
  direction?: HierarchyDirection
}

const resolveGaps = (options: StructuralLayoutOptions) => ({
  levelGap: options.levelGap ?? LEVEL_GAP_PX,
  siblingGap: options.siblingGap ?? SIBLING_GAP_PX,
  componentGap: options.componentGap ?? COMPONENT_GAP_PX,
})

/** Nodes of one component grouped by level, both levels and ids sorted. */
const componentBands = (
  members: readonly string[],
  hierarchy: HierarchyLevels,
): Map<number, string[]> => {
  const bands = new Map<number, string[]>()
  for (const id of members) {
    const level = hierarchy.levelOf.get(id) ?? 0
    const band = bands.get(level)
    if (band) band.push(id)
    else bands.set(level, [id])
  }
  for (const band of bands.values()) band.sort(compareIds)
  return bands
}

/**
 * Lay a topology out as a rooted hierarchy: one row per level, siblings spread
 * horizontally, disconnected components side by side.
 *
 * `direction` only ever reflects the rows — `children-below` grows downward from
 * the roots, `children-above` grows upward — so reversing it is a real change of
 * reading direction, not a renamed grid. Horizontal assignment is identical in
 * both.
 */
export const hierarchicalLayout = (
  topology: LayoutTopology,
  options: StructuralLayoutOptions = {},
): StructuralLayoutResult => {
  const hierarchy = computeHierarchyLevels(topology)
  const { levelGap, siblingGap, componentGap } = resolveGaps(options)
  const components = topologyComponents(topology)
  const points: LayoutPoint[] = []
  let blockLeft = 0

  for (const members of components) {
    const bands = componentBands(members, hierarchy)
    const widest = Math.max(...Array.from(bands.values(), (band) => band.length), 1)
    const blockWidth = widest * siblingGap
    for (const [level, band] of bands) {
      const row = options.direction === 'children-above' ? hierarchy.depth - level : level
      for (const [index, id] of band.entries()) {
        points.push({
          id,
          x: blockLeft + blockWidth / 2 + (index - (band.length - 1) / 2) * siblingGap,
          y: row * levelGap,
        })
      }
    }
    blockLeft += blockWidth + componentGap
  }

  return {
    points: normalizeOrigin(points.sort((a, b) => compareIds(a.id, b.id))),
    levels: hierarchy.levelOf,
    warnings: hierarchy.warnings,
  }
}

/** Number of nodes a ring of `radius` holds at `siblingGap` spacing. */
const ringCapacity = (radius: number, siblingGap: number): number =>
  Math.max(1, Math.floor((2 * Math.PI * radius) / siblingGap))

/**
 * Radially lay a topology out: level 0 at the centre, each deeper level on its
 * own ring, and every disconnected component confined to its own angular sector
 * so unrelated groups never interleave.
 *
 * A level wider than its ring's circumference spills onto the next ring, which
 * is how a corpus of isolated nodes (everything at level 0, no structure at all)
 * becomes a readable sunflower instead of a pile at the centre.
 */
export const radialLayout = (
  topology: LayoutTopology,
  options: StructuralLayoutOptions = {},
): StructuralLayoutResult => {
  const hierarchy = computeHierarchyLevels(topology)
  const { siblingGap, levelGap: ringGap } = resolveGaps(options)
  const components = topologyComponents(topology)
  const points: LayoutPoint[] = []
  const componentCount = Math.max(1, components.length)

  components.forEach((members, componentIndex) => {
    const sectorWidth = (2 * Math.PI) / componentCount
    const sectorStart = componentIndex * sectorWidth
    const bands = componentBands(members, hierarchy)
    // Ring → ids, filled level by level; deeper levels never share a ring with
    // shallower ones so the radial distance keeps its meaning.
    const rings = new Map<number, string[]>()
    let nextRing = 0
    for (const level of [...bands.keys()].sort((a, b) => a - b)) {
      const band = bands.get(level) ?? []
      let offset = 0
      while (offset < band.length) {
        const ring = Math.max(level, nextRing)
        const bucket = rings.get(ring) ?? []
        const radius = ringGap * Math.sqrt(ring + 1)
        const room = Math.max(0, ringCapacity(radius, siblingGap) - bucket.length)
        const slice = band.slice(offset, offset + Math.max(1, room))
        bucket.push(...slice)
        rings.set(ring, bucket)
        offset += slice.length
        nextRing = ring + 1
      }
    }
    for (const [ringIndex, ring] of [...rings.entries()].sort((a, b) => a[0] - b[0])) {
      const radius = ringGap * Math.sqrt(ringIndex + 1)
      ring.forEach((id, index) => {
        const span = sectorWidth / Math.max(1, ring.length)
        const angle = sectorStart + sectorWidth / 2 + (index - (ring.length - 1) / 2) * span
        points.push({ id, x: radius * Math.cos(angle), y: radius * Math.sin(angle) })
      })
    }
  })

  return {
    points: normalizeOrigin(points.sort((a, b) => compareIds(a.id, b.id))),
    levels: hierarchy.levelOf,
    warnings: hierarchy.warnings,
  }
}

/** Options for the bounded force relaxation. */
export interface ForceLayoutOptions extends StructuralLayoutOptions {
  /** Starting coordinates; ids without one are seeded on a deterministic ring. */
  initial?: readonly LayoutPoint[]
  /**
   * Ids whose authored coordinate is authoritative and must not move. Supplying
   * pins also keeps the result in the caller's coordinate frame (no re-basing).
   */
  pinnedIds?: readonly string[]
  /** Iteration budget, clamped to `FORCE_LAYOUT_MAX_ITERATIONS`. */
  iterations?: number
}

/** Result of a bounded force relaxation, including the budget actually spent. */
export interface ForceLayoutResult extends StructuralLayoutResult {
  iterations: number
}

/** A mutable coordinate pair used while relaxing. */
interface MutablePoint {
  x: number
  y: number
}

/** Deterministic seed ring for nodes the caller has no coordinate for. */
const seedPositions = (ids: readonly string[], siblingGap: number): Map<string, MutablePoint> => {
  const seeded = new Map<string, MutablePoint>()
  const radius = siblingGap * Math.sqrt(Math.max(1, ids.length))
  ids.forEach((id, index) => {
    const angle = (2 * Math.PI * index) / Math.max(1, ids.length)
    seeded.set(id, { x: radius * Math.cos(angle), y: radius * Math.sin(angle) })
  })
  return seeded
}

/** Spatial hash cell key at force spacing. */
const forceCellKey = (x: number, y: number, cell: number): string =>
  `${Math.floor(x / cell)}:${Math.floor(y / cell)}`

/** Moves `point` by at most `FORCE_MAX_STEP_PX` towards the summed displacement. */
const applyDisplacement = (point: MutablePoint, dx: number, dy: number): void => {
  const length = Math.hypot(dx, dy)
  if (length === 0) return
  const step = Math.min(length, FORCE_MAX_STEP_PX)
  point.x += (dx / length) * step
  point.y += (dy / length) * step
}

/**
 * Bounded relation-weighted force relaxation.
 *
 * Every iteration pulls linked nodes towards `siblingGap` and pushes apart the
 * pairs that ended up closer than that, with all displacements accumulated
 * before they are applied. The result therefore depends on the topology and on
 * the iteration count, never on traversal order; `pinnedIds` nodes keep their
 * authored coordinate but still push their neighbours away, so a pinned layout
 * stays where its author put it.
 */
export const forceLayout = (
  topology: LayoutTopology,
  options: ForceLayoutOptions = {},
): ForceLayoutResult => {
  const { siblingGap } = resolveGaps(options)
  const hierarchy = computeHierarchyLevels(topology)
  const budget = Math.max(
    0,
    Math.min(options.iterations ?? FORCE_LAYOUT_MAX_ITERATIONS, FORCE_LAYOUT_MAX_ITERATIONS),
  )
  const positions = seedPositions(topology.nodeIds, siblingGap)
  for (const start of options.initial ?? []) {
    if (!positions.has(start.id)) continue
    positions.set(start.id, { x: start.x, y: start.y })
  }
  const pinnedIds = options.pinnedIds ?? []
  const pinned = new Set(pinnedIds)
  const movable = topology.nodeIds.filter((id) => !pinned.has(id))

  for (let iteration = 0; iteration < budget; iteration += 1) {
    const displacement = new Map<string, MutablePoint>(
      movable.map((id) => [id, { x: 0, y: 0 }]),
    )
    const push = (id: string, dx: number, dy: number): void => {
      const target = displacement.get(id)
      if (!target) return
      target.x += dx
      target.y += dy
    }

    for (const link of topology.links) {
      const from = positions.get(link.from)
      const to = positions.get(link.to)
      if (!from || !to) continue
      const dx = to.x - from.x
      const dy = to.y - from.y
      const distance = Math.hypot(dx, dy)
      if (distance === 0) continue
      const pull = (distance - siblingGap) * FORCE_SPRING_STRENGTH
      push(link.from, (dx / distance) * pull, (dy / distance) * pull)
      push(link.to, (-dx / distance) * pull, (-dy / distance) * pull)
    }

    const buckets = new Map<string, string[]>()
    for (const id of topology.nodeIds) {
      const point = positions.get(id)
      if (!point) continue
      const key = forceCellKey(point.x, point.y, siblingGap)
      const bucket = buckets.get(key)
      if (bucket) bucket.push(id)
      else buckets.set(key, [id])
    }

    for (const id of movable) {
      const point = positions.get(id)
      if (!point) continue
      const cellX = Math.floor(point.x / siblingGap)
      const cellY = Math.floor(point.y / siblingGap)
      for (let x = cellX - 1; x <= cellX + 1; x += 1) {
        for (let y = cellY - 1; y <= cellY + 1; y += 1) {
          for (const other of buckets.get(`${x}:${y}`) ?? []) {
            const peer = positions.get(other)
            if (!peer) continue
            // A movable/movable pair is relaxed once, from the smaller id:
            // visiting it from both ends would double the separating step and
            // overshoot the target spacing. A pinned peer never moves, so
            // skipping it would leave its neighbour inside it — it is visited
            // from whichever side the loop reaches it.
            const peerPinned = pinned.has(other)
            if (!peerPinned && compareIds(other, id) <= 0) continue
            const dx = point.x - peer.x
            const dy = point.y - peer.y
            const distance = Math.hypot(dx, dy)
            if (distance >= siblingGap) continue
            // With one immovable endpoint the movable node takes the whole step.
            const overlap = peerPinned ? siblingGap - distance : (siblingGap - distance) / 2
            const ux = distance === 0 ? 1 : dx / distance
            const uy = distance === 0 ? 0 : dy / distance
            push(id, ux * overlap, uy * overlap)
            push(other, -ux * overlap, -uy * overlap)
          }
        }
      }
    }

    for (const [id, delta] of displacement) {
      const point = positions.get(id)
      if (!point) continue
      applyDisplacement(point, delta.x, delta.y)
    }
  }

  const points = topology.nodeIds.map((id) => {
    const point = positions.get(id) ?? { x: 0, y: 0 }
    return { id, x: point.x, y: point.y }
  })

  return {
    // With authored pins the caller's frame is authoritative: re-basing would
    // move the very coordinates the caller said must not move.
    points: pinnedIds.length > 0 ? points : normalizeOrigin(points),
    levels: hierarchy.levelOf,
    warnings: hierarchy.warnings,
    iterations: budget,
  }
}

/** The three structural modes this module implements. */
