import { describe, it, expect } from 'vitest'
import { findRelatedEntities, RELATED_LIMIT } from './related-entities'
import type { Entity } from './types'

const entity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e-1',
  name: 'Entity',
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

describe('findRelatedEntities', () => {
  it('matches an entity by a shared alias', () => {
    const subject = entity({ id: 'a', name: 'Robert Smith', aliases: ['Bob'] })
    const candidate = entity({ id: 'b', name: 'Bobby', aliases: ['bob'] })
    const [first] = findRelatedEntities(subject, [subject, candidate])
    expect(first?.entity.id).toBe('b')
    expect(first?.reason).toContain('shared alias')
  })

  it('matches by tag and by link in either direction', () => {
    const subject = entity({ id: 'a', name: 'Alpha', tags: ['research'], links: [{ targetId: 'c', relation: 'relates' }] })
    const tagged = entity({ id: 'b', name: 'Beta', tags: ['Research'] })
    const linked = entity({ id: 'c', name: 'Gamma' })
    const ids = findRelatedEntities(subject, [subject, tagged, linked]).map((r) => r.entity.id)
    expect(ids).toContain('b')
    expect(ids).toContain('c')
  })

  it('excludes the entity itself and unrelated records', () => {
    const subject = entity({ id: 'a', name: 'Alpha', tags: ['alpha'] })
    const unrelated = entity({ id: 'b', name: 'Zeta', description: 'Nothing shared here.' })
    expect(findRelatedEntities(subject, [subject, unrelated])).toEqual([])
  })

  it('caps the result list and orders by score', () => {
    const subject = entity({ id: 'a', name: 'Alpha', tags: ['shared'] })
    const candidates = Array.from({ length: RELATED_LIMIT + 2 }, (_, index) =>
      entity({ id: `c-${index}`, name: `Candidate ${index}`, tags: ['shared'] }),
    )
    const results = findRelatedEntities(subject, [subject, ...candidates])
    expect(results).toHaveLength(RELATED_LIMIT)
    expect(results.map((r) => r.entity.name)).toEqual([
      'Candidate 0', 'Candidate 1', 'Candidate 2', 'Candidate 3',
    ])
  })

  it('ranks a shared alias above a shared tag', () => {
    const subject = entity({ id: 'a', name: 'Alpha', aliases: ['shared-alias'], tags: ['shared-tag'] })
    const aliasMatch = entity({ id: 'b', name: 'Beta', aliases: ['shared-alias'] })
    const tagMatch = entity({ id: 'c', name: 'Gamma', tags: ['shared-tag'] })
    expect(findRelatedEntities(subject, [subject, tagMatch, aliasMatch])[0]?.entity.id).toBe('b')
  })
})
