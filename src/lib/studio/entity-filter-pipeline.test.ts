import { describe, expect, it } from 'vitest'
import type { CustomTypeField } from './custom-types'
import type { Entity } from './types'
import {
  EMPTY_ENTITY_FILTER_FACETS,
  applyEntityFilterFacets,
  buildEntityFilter,
  type EntityFilterFacets,
} from './entity-filter-pipeline'

const FIELDS: CustomTypeField[] = [
  { id: 'status', label: 'Status', kind: 'text' },
  { id: 'due', label: 'Due date', kind: 'date' },
]

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Project Alpha',
  type: 'project-x',
  description: 'A project',
  content: '# heading',
  tags: ['research'],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T09:00:00.000Z',
  links: [],
  ...overrides,
})

const FACETS: EntityFilterFacets = {
  tagQuery: '',
  hasDescriptionOnly: false,
  propertyPredicates: [],
}

describe('buildEntityFilter', () => {
  it('counts every active facet, predicates included', () => {
    const filter = buildEntityFilter(
      {
        tagQuery: '  research ',
        hasDescriptionOnly: true,
        propertyPredicates: [
          { field: 'status', op: 'equals', value: 'unblocked' },
          { field: 'due', op: 'between', value: '2026-03-01', valueTo: '2026-03-31' },
        ],
      },
      FIELDS,
    )
    expect(filter.activeCount).toBe(4)
    expect(EMPTY_ENTITY_FILTER_FACETS.tagQuery).toBe('')
  })

  it('counts nothing when no facet is active', () => {
    expect(buildEntityFilter(FACETS, FIELDS).activeCount).toBe(0)
    expect(buildEntityFilter({ ...FACETS, tagQuery: '   ' }, FIELDS).activeCount).toBe(0)
  })

  it('does not count a predicate the active type cannot answer', () => {
    const filter = buildEntityFilter(
      {
        ...FACETS,
        propertyPredicates: [
          { field: 'gone', op: 'equals', value: 'x' },
          { field: 'status', op: 'equals', value: 'unblocked' },
        ],
      },
      FIELDS,
    )
    expect(filter.activeCount).toBe(1)
    expect(filter.propertyPredicates).toEqual([{ field: 'status', op: 'equals', value: 'unblocked' }])
    expect(filter.droppedPropertyPredicates).toHaveLength(1)
  })

  it('applies the tag filter as a case-insensitive substring over tags', () => {
    const filter = buildEntityFilter({ ...FACETS, tagQuery: 'SEARCH' }, FIELDS)
    expect(filter.passes(makeEntity())).toBe(true)
    expect(filter.passes(makeEntity({ tags: ['other'] }))).toBe(false)
    expect(filter.passes(makeEntity({ tags: [] }))).toBe(false)
  })

  it('applies the description-only facet to a blank description', () => {
    const filter = buildEntityFilter({ ...FACETS, hasDescriptionOnly: true }, FIELDS)
    expect(filter.passes(makeEntity())).toBe(true)
    expect(filter.passes(makeEntity({ description: '   ' }))).toBe(false)
  })

  it('applies property predicates together with the other facets', () => {
    const filter = buildEntityFilter(
      {
        tagQuery: 'research',
        hasDescriptionOnly: true,
        propertyPredicates: [{ field: 'status', op: 'equals', value: 'unblocked' }],
      },
      FIELDS,
    )
    expect(filter.passes(makeEntity({ properties: { status: 'unblocked' } }))).toBe(true)
    expect(filter.passes(makeEntity({ properties: { status: 'blocked' } }))).toBe(false)
    // Each facet can veto on its own.
    expect(
      filter.passes(makeEntity({ tags: ['misc'], properties: { status: 'unblocked' } })),
    ).toBe(false)
  })

  it('passes everything when no facet is active', () => {
    const filter = buildEntityFilter(FACETS, null)
    expect(filter.passes(makeEntity())).toBe(true)
    expect(applyEntityFilterFacets([makeEntity()], FACETS, null).entities).toHaveLength(1)
  })
})

describe('applyEntityFilterFacets', () => {
  it('returns matching entities in input order and reports the removals', () => {
    const entities = [
      makeEntity({ id: 'a', properties: { status: 'unblocked' } }),
      makeEntity({ id: 'b', properties: { status: 'blocked' } }),
      makeEntity({ id: 'c', properties: { status: 'unblocked' } }),
    ]
    const outcome = applyEntityFilterFacets(
      entities,
      { ...FACETS, propertyPredicates: [{ field: 'status', op: 'equals', value: 'unblocked' }] },
      FIELDS,
    )
    expect(outcome.entities.map((entity) => entity.id)).toEqual(['a', 'c'])
    expect(outcome.droppedPropertyPredicates).toEqual([])
  })

  it('keeps every entity when the only predicate is stale, and says why', () => {
    // A saved view written before a field was renamed must not empty the list
    // silently: the predicate is reported and ignored.
    const entities = [makeEntity({ id: 'a' }), makeEntity({ id: 'b' })]
    const outcome = applyEntityFilterFacets(
      entities,
      { ...FACETS, propertyPredicates: [{ field: 'renamed', op: 'equals', value: 'x' }] },
      FIELDS,
    )
    expect(outcome.entities.map((entity) => entity.id)).toEqual(['a', 'b'])
    expect(outcome.droppedPropertyPredicates).toEqual([
      { predicate: { field: 'renamed', op: 'equals', value: 'x' }, reason: 'unknown-field' },
    ])
  })
})
