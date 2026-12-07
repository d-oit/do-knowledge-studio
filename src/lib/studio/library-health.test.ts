import { describe, it, expect } from 'vitest'
import { buildLibraryHealth, summarizeHealth } from './library-health'
import type { Claim, Entity } from './types'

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

const claim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c-1',
  entityId: 'e-1',
  statement: 'A claim',
  confidence: 0.5,
  verification: 'unverified',
  ...overrides,
})

describe('buildLibraryHealth', () => {
  it('reports nothing for a clean corpus', () => {
    const issues = buildLibraryHealth([entity()], [claim()])
    expect(issues).toEqual([])
    expect(summarizeHealth(issues)).toEqual({ errors: 0, warnings: 0, total: 0 })
  })

  it('reports a link whose target no longer exists', () => {
    const issues = buildLibraryHealth(
      [entity({ links: [{ targetId: 'missing', relation: 'mentions' }] })],
      [],
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.kind).toBe('broken-link')
    expect(issues[0]?.severity).toBe('error')
  })

  it('reports a claim whose entity was deleted', () => {
    const issues = buildLibraryHealth([], [claim({ entityId: 'gone' })])
    expect(issues[0]?.kind).toBe('orphan-claim')
    expect(issues[0]?.detail).toContain('A claim')
  })

  it('groups duplicate titles case- and punctuation-insensitively', () => {
    const issues = buildLibraryHealth(
      [
        entity({ id: 'a', name: 'Second Brain' }),
        entity({ id: 'b', name: 'second-brain' }),
        entity({ id: 'c', name: 'Unrelated' }),
      ],
      [],
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.kind).toBe('duplicate-name')
    expect(issues[0]?.entityIds).toEqual(['a', 'b'])
  })

  it('sorts errors before warnings', () => {
    const issues = buildLibraryHealth(
      [
        entity({ id: 'a', name: 'Same', links: [{ targetId: 'gone', relation: 'x' }] }),
        entity({ id: 'b', name: 'Same' }),
      ],
      [claim({ entityId: 'gone' })],
    )
    expect(issues.map((issue) => issue.severity)).toEqual(['error', 'error', 'warning'])
  })
})
