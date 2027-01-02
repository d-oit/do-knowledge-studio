import { describe, it, expect } from 'vitest'
import type { Entity, Claim } from '@/lib/studio/types'
import type { ValidatedGraph, ValidatedLink, ValidatedTag, ValidatedMindMap } from '@/lib/studio/schema'
import {
  DEFAULT_DEPENDENCY_POLICY,
  resolveExportSelection,
  type DependencyPolicy,
  type ExportSelectionSource,
} from './selection'

/** Builds an entity with only the fields the resolver reads. */
const makeEntity = (id: string, overrides: Partial<Entity> = {}): Entity => ({
  id,
  name: `Entity ${id}`,
  type: 'note',
  description: `description ${id}`,
  content: `content ${id}`,
  tags: [],
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

/** Builds a claim owned by `entityId`. */
const makeClaim = (id: string, entityId: string): Claim => ({
  id,
  entityId,
  statement: `statement ${id}`,
  confidence: 0.8,
  verification: 'verified',
})

/** Builds a store-level link record. */
const makeLink = (id: string, sourceId: string, targetId: string): ValidatedLink => ({
  id,
  sourceId,
  targetId,
  type: 'relates-to',
  createdAt: '2027-01-01T00:00:00.000Z',
})

/** Builds a tag record. */
const makeTag = (name: string): ValidatedTag => ({ id: `tag-${name}`, name })

/** Secret planted in every unselected record; must never reach a scoped payload. */
const SECRET = 'SECRET-1449-do-not-export'

/**
 * Four entities: `e1` and `e2` are friends (e1 -> e2); `e3` is the secret note
 * that must never leak into a selection that does not name it; `e4` points at
 * `e3` so an inbound link exists for the `e3` side.
 */
const ENTITIES: Entity[] = [
  makeEntity('e1', {
    name: 'Alpha',
    tags: ['work'],
    links: [{ targetId: 'e2', relation: 'cites' }],
  }),
  makeEntity('e2', { name: 'Beta', tags: ['work', 'shared'] }),
  makeEntity('e3', {
    name: 'Secret note',
    tags: ['private'],
    content: SECRET,
    description: SECRET,
    links: [{ targetId: 'e1', relation: 'mentions' }],
  }),
  makeEntity('e4', { name: 'Delta', tags: ['work'], links: [{ targetId: 'e3', relation: 'cites' }] }),
]

const CLAIMS: Claim[] = [
  makeClaim('c1', 'e1'),
  makeClaim('c2', 'e1'),
  makeClaim('c3', 'e2'),
  makeClaim('c4', 'e3'),
  makeClaim('c5', 'e4'),
]

const LINKS: ValidatedLink[] = [
  makeLink('l1', 'e1', 'e2'),
  makeLink('l2', 'e1', 'e3'),
  makeLink('l3', 'e4', 'e3'),
  makeLink('l4', 'e3', 'e1'),
]

const TAGS: ValidatedTag[] = [makeTag('work'), makeTag('shared'), makeTag('private')]

const GRAPH: ValidatedGraph = {
  nodes: [
    { id: 'e1', label: 'Alpha', type: 'note', x: 0, y: 0 },
    { id: 'e3', label: 'Secret note', type: 'note', x: 1, y: 1 },
  ],
  edges: [{ id: 'g1', source: 'e1', target: 'e3', relation: 'relates-to' }],
}

const MIND_MAP: ValidatedMindMap = {
  nodes: [
    { id: 'e1', label: 'Alpha', type: 'note', x: 0, y: 0 },
    { id: 'e3', label: 'Secret note', type: 'note', x: 1, y: 1 },
  ],
  edges: [{ id: 'm1', source: 'e1', target: 'e3', relation: 'branch' }],
}

/** The full corpus every test resolves against. */
const SOURCE: ExportSelectionSource = {
  entities: ENTITIES,
  claims: CLAIMS,
  links: LINKS,
  tags: TAGS,
  graph: GRAPH,
  mindMap: MIND_MAP,
}

/** Resolves `scope` against the shared corpus with an explicit policy. */
const resolve = (
  scope: Parameters<typeof resolveExportSelection>[1],
  policy: DependencyPolicy = DEFAULT_DEPENDENCY_POLICY,
  source: ExportSelectionSource = SOURCE,
) => resolveExportSelection(source, scope, policy)

describe('resolveExportSelection: full workspace', () => {
  it('returns the whole corpus by reference and reports nothing skipped', () => {
    const plan = resolve({ kind: 'workspace' })
    expect(plan.entities).toBe(ENTITIES)
    expect(plan.claims).toBe(CLAIMS)
    expect(plan.links).toBe(LINKS)
    expect(plan.tags).toBe(TAGS)
    expect(plan.graph).toBe(GRAPH)
    expect(plan.mindMap).toBe(MIND_MAP)
    expect(plan.excluded).toEqual({ entities: 0, claims: 0, links: 0, tags: 0, canvasNodes: 0 })
    expect(plan.selectedMissingIds).toEqual([])
    expect(plan.stubbedLinks).toEqual([])
    expect(plan.droppedLinks).toBe(0)
    expect(plan.empty).toBe(false)
    expect(plan.lossy).toBe(false)
  })
})

describe('resolveExportSelection: explicit selection', () => {
  it('includes only the chosen entities and the claims that belong to them', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e2'] })
    expect(plan.entities.map((e) => e.id)).toEqual(['e2'])
    expect(plan.claims.map((c) => c.id)).toEqual(['c3'])
    expect(plan.excluded.entities).toBe(3)
    expect(plan.excluded.claims).toBe(4)
    expect(plan.empty).toBe(false)
  })

  it('keeps the corpus order of the chosen entities, not the click order', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e4', 'e1'] })
    expect(plan.entities.map((e) => e.id)).toEqual(['e1', 'e4'])
  })

  it('never leaks the content of an unselected record', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e1', 'e2'] })
    const artifact = JSON.stringify({
      entities: plan.entities,
      claims: plan.claims,
      links: plan.links,
      tags: plan.tags,
      graph: plan.graph,
      mindMap: plan.mindMap,
    })
    expect(artifact).not.toContain(SECRET)
    // The stub metadata is the one disclosed reference: ids only, no content.
    expect(plan.stubbedLinks.map((s) => s.foreignEntityId)).toContain('e3')
  })
})

describe('resolveExportSelection: grouping scopes', () => {
  it('expands a tag to every entity carrying it', () => {
    const plan = resolve({ kind: 'tag', tag: 'work' })
    expect(plan.entities.map((e) => e.id)).toEqual(['e1', 'e2', 'e4'])
    expect(plan.claims.map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c5'])
  })

  it('treats a tag nobody carries as empty instead of falling back to the corpus', () => {
    const plan = resolve({ kind: 'tag', tag: 'no-such-tag' })
    expect(plan.entities).toEqual([])
    expect(plan.empty).toBe(true)
  })

  it('exports exactly the evaluated saved-collection domain it was given', () => {
    const plan = resolve({ kind: 'saved-search', entityIds: ['e3'] })
    expect(plan.entities.map((e) => e.id)).toEqual(['e3'])
    expect(plan.empty).toBe(false)
  })

  it('treats an empty saved-collection result as empty', () => {
    const plan = resolve({ kind: 'saved-search', entityIds: [] })
    expect(plan.entities).toEqual([])
    expect(plan.empty).toBe(true)
  })

  it('reports selected ids that no longer exist without exporting the corpus fallback', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e1', 'deleted-in-another-tab'] })
    expect(plan.entities.map((e) => e.id)).toEqual(['e1'])
    expect(plan.selectedMissingIds).toEqual(['deleted-in-another-tab'])
    expect(plan.lossy).toBe(true)
    expect(plan.empty).toBe(false)
  })

  it('refuses an empty explicit selection', () => {
    const plan = resolve({ kind: 'entities', entityIds: [] })
    expect(plan.empty).toBe(true)
    expect(plan.entities).toEqual([])
  })
})

describe('resolveExportSelection: outgoing link dependencies', () => {
  it('retains links to unselected records as disclosed stubs by default', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e1'] })
    // The entity keeps its inline pointer, and the store link to e3 survives.
    expect(plan.entities[0].links).toEqual([{ targetId: 'e2', relation: 'cites' }])
    expect(plan.links.map((l) => l.id).sort()).toEqual(['l1', 'l2'])
    // Three exported references name ids the artifact does not carry: the
    // inline pointer to e2, the canvas link e1->e2, and the canvas link
    // e1->e3. Each is disclosed, because each one survives into the file.
    expect(plan.stubbedLinks).toEqual([
      {
        sourceId: 'e1',
        targetId: 'e2',
        direction: 'outgoing',
        foreignEntityId: 'e2',
        foreignEntityName: 'Beta',
      },
      {
        sourceId: 'e1',
        targetId: 'e2',
        direction: 'outgoing',
        foreignEntityId: 'e2',
        foreignEntityName: 'Beta',
      },
      {
        sourceId: 'e1',
        targetId: 'e3',
        direction: 'outgoing',
        foreignEntityId: 'e3',
        foreignEntityName: 'Secret note',
      },
    ])
    expect(plan.droppedLinks).toBe(0)
    expect(plan.lossy).toBe(false)
  })

  it('drops outgoing links on request and counts what it removed', () => {
    const plan = resolve(
      { kind: 'entities', entityIds: ['e1'] },
      { outgoingLinks: 'drop', includeInboundLinks: false },
    )
    // e2 is outside the selection, so the inline pointer and l1 go too.
    expect(plan.entities[0].links).toEqual([])
    expect(plan.links).toEqual([])
    // One inline pointer plus two store links (e1->e2, e1->e3).
    expect(plan.droppedLinks).toBe(3)
    expect(plan.lossy).toBe(true)
  })

  it('excludes inbound links by default and includes them only when asked', () => {
    const excluded = resolve({ kind: 'entities', entityIds: ['e1'] })
    expect(excluded.links.map((l) => l.id)).toEqual(['l1', 'l2'])
    expect(excluded.excluded.links).toBe(2)

    const included = resolve(
      { kind: 'entities', entityIds: ['e1'] },
      { outgoingLinks: 'stub', includeInboundLinks: true },
    )
    expect(included.links.map((l) => l.id).sort()).toEqual(['l1', 'l2', 'l4'])
    expect(included.stubbedLinks.filter((s) => s.direction === 'inbound')).toEqual([
      { sourceId: 'e3', targetId: 'e1', direction: 'inbound', foreignEntityId: 'e3', foreignEntityName: 'Secret note' },
    ])
  })

  it('keeps entity identity when no link has to be removed', () => {
    const plan = resolve(
      { kind: 'entities', entityIds: ['e2'] },
      { outgoingLinks: 'drop', includeInboundLinks: false },
    )
    expect(plan.entities[0]).toBe(ENTITIES[1])
  })

  it('never exports an orphan claim', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e1'] })
    for (const claim of plan.claims) expect(plan.entities.some((e) => e.id === claim.entityId)).toBe(true)
  })
})

describe('resolveExportSelection: canvas and tag dependencies', () => {
  it('prunes graph and mind-map records that reference unselected entities', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e1'] })
    expect(plan.graph?.nodes.map((n) => n.id)).toEqual(['e1'])
    expect(plan.graph?.edges).toEqual([])
    expect(plan.mindMap?.nodes.map((n) => n.id)).toEqual(['e1'])
    expect(plan.mindMap?.edges).toEqual([])
    expect(plan.excluded.canvasNodes).toBe(4)
  })

  it('keeps only tag records an included entity uses', () => {
    const plan = resolve({ kind: 'entities', entityIds: ['e1'] })
    expect(plan.tags.map((t) => t.name)).toEqual(['work'])
    expect(plan.excluded.tags).toBe(2)
  })

  it('leaves optional sections undefined when the source has none', () => {
    const plan = resolveExportSelection(
      { entities: ENTITIES, claims: CLAIMS },
      { kind: 'entities', entityIds: ['e1'] },
    )
    expect(plan.links).toEqual([])
    expect(plan.tags).toEqual([])
    expect(plan.graph).toBeUndefined()
    expect(plan.mindMap).toBeUndefined()
    expect(plan.excluded.canvasNodes).toBe(0)
  })
})
