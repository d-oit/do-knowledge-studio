import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

import { toast } from 'sonner'
import type { Entity, Claim } from '@/lib/studio/types'
import { DEFAULT_DEPENDENCY_POLICY, resolveExportSelection } from '@/lib/export/selection'
import { buildExportResult } from './export-result'
import {
  describeEmptyScope,
  describeExportResult,
  reportExportOutcome,
} from './export-result-copy'

/** Twelve entities so scope copy has a denominator. */
const ENTITIES: Entity[] = Array.from({ length: 12 }, (_, index) => ({
  id: `e${index + 1}`,
  name: `Entity e${index + 1}`,
  type: 'note' as const,
  description: '',
  content: '',
  tags: index < 3 ? ['work'] : [],
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  links: [],
}))

const CLAIMS: Claim[] = ENTITIES.map((entity) => ({
  id: `c-${entity.id}`,
  entityId: entity.id,
  statement: 's',
  confidence: 0.5,
  verification: 'unverified' as const,
}))

const SOURCE = { entities: ENTITIES, claims: CLAIMS }

/** Labels the handler would pass for a format (already localized). */
const LABELS = { title: 'JSON export downloaded', body: 'All records exported as JSON.' }

describe('buildExportResult', () => {
  it('reports a whole-workspace export as complete with nothing excluded', () => {
    const plan = resolveExportSelection(SOURCE, { kind: 'workspace' })
    const result = buildExportResult('json', plan)
    expect(result.complete).toBe(true)
    expect(result.included).toEqual({ entities: 12, claims: 12, links: 0, tags: 0 })
    expect(result.excluded).toEqual({ entities: 0, claims: 0, links: 0, tags: 0, canvasNodes: 0 })
    expect(result.totalEntities).toBe(12)
    expect(result.missingRecordIds).toEqual([])
    expect(result.removedLinks).toBe(0)
    expect(result.stubLinks).toBe(0)
  })

  it('reports a scoped export as complete when only intentional exclusions happened', () => {
    const plan = resolveExportSelection(SOURCE, { kind: 'entities', entityIds: ['e1', 'e2'] })
    const result = buildExportResult('markdown', plan)
    expect(result.complete).toBe(true)
    expect(result.included.entities).toBe(2)
    expect(result.excluded.entities).toBe(10)
    expect(result.totalEntities).toBe(12)
  })

  it('is not complete when a selected record no longer exists', () => {
    const plan = resolveExportSelection(SOURCE, {
      kind: 'entities',
      entityIds: ['e1', 'gone'],
    })
    const result = buildExportResult('html', plan)
    expect(result.complete).toBe(false)
    expect(result.missingRecordIds).toEqual(['gone'])
  })

  it('is not complete when the link policy removed a record', () => {
    const plan = resolveExportSelection(
      { entities: [ENTITIES[0]], claims: [] },
      { kind: 'entities', entityIds: ['e1'] },
      DEFAULT_DEPENDENCY_POLICY,
    )
    expect(buildExportResult('pdf', plan).complete).toBe(true)

    const linked = {
      entities: [{ ...ENTITIES[0], links: [{ targetId: 'e9', relation: 'cites' }] }, ENTITIES[8]],
      claims: [],
    }
    const dropped = resolveExportSelection(
      linked,
      { kind: 'entities', entityIds: ['e1'] },
      { outgoingLinks: 'drop', includeInboundLinks: false },
    )
    const result = buildExportResult('pdf', dropped)
    expect(result.removedLinks).toBe(1)
    expect(result.complete).toBe(false)
  })
})

describe('describeExportResult', () => {
  it('keeps the whole-workspace copy byte-identical to the format label', () => {
    const plan = resolveExportSelection(SOURCE, { kind: 'workspace' })
    const copy = describeExportResult(buildExportResult('json', plan), LABELS)
    expect(copy).toEqual({ level: 'success', title: LABELS.title, description: LABELS.body })
  })

  it('states the scope when a selection is exported without losses', () => {
    const plan = resolveExportSelection(SOURCE, { kind: 'entities', entityIds: ['e1', 'e2'] })
    const copy = describeExportResult(buildExportResult('json', plan), LABELS)
    expect(copy.level).toBe('success')
    expect(copy.title).toBe(LABELS.title)
    expect(copy.description).toContain('2 of 12 entities')
    expect(copy.description).toContain(LABELS.body)
  })

  it('discloses dependency stubs in the scope line', () => {
    const plan = resolveExportSelection(
      {
        entities: [{ ...ENTITIES[0], links: [{ targetId: 'e9', relation: 'cites' }] }, ENTITIES[8]],
        claims: [],
      },
      { kind: 'entities', entityIds: ['e1'] },
    )
    const copy = describeExportResult(buildExportResult('json', plan), LABELS)
    expect(copy.level).toBe('success')
    expect(copy.description).toContain('1 link reference')
  })

  it('warns instead of claiming success when records were skipped', () => {
    const plan = resolveExportSelection(SOURCE, { kind: 'entities', entityIds: ['e1', 'gone'] })
    const copy = describeExportResult(buildExportResult('json', plan), LABELS)
    expect(copy.level).toBe('warning')
    expect(copy.title).not.toBe(LABELS.title)
    expect(copy.title).toContain('1 of 12')
    expect(copy.title.toLowerCase()).toContain('skipped')
    expect(copy.description).toContain('no longer exist')
    expect(copy.description).not.toContain('exported successfully')
  })

  it('names both skip causes when a result has more than one', () => {
    const source = {
      entities: [
        { ...ENTITIES[0], links: [{ targetId: 'e9', relation: 'cites' }] },
        ENTITIES[8],
      ],
      claims: [],
    }
    const plan = resolveExportSelection(
      source,
      { kind: 'entities', entityIds: ['e1', 'gone'] },
      { outgoingLinks: 'drop', includeInboundLinks: false },
    )
    const copy = describeExportResult(buildExportResult('json', plan), LABELS)
    expect(copy.level).toBe('warning')
    expect(copy.description).toContain('no longer exist')
    expect(copy.description).toContain('removed by the link policy')
  })

  it('refuses an empty scope without substituting the full workspace', () => {
    const copy = describeEmptyScope()
    expect(copy.level).toBe('error')
    expect(copy.title.toLowerCase()).toContain('nothing selected')
    expect(copy.description).toContain('full workspace')
  })
})

describe('reportExportOutcome', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('routes each level to its own toast severity', () => {
    const announce = vi.fn()
    reportExportOutcome({ level: 'warning', title: 'partial', description: 'one skipped' }, announce)
    expect(toast.warning).toHaveBeenCalledWith('partial', { description: 'one skipped' })
    expect(toast.success).not.toHaveBeenCalled()
    expect(announce).toHaveBeenCalledWith('partial — one skipped')
  })

  it('never uses the success channel for a refused export', () => {
    reportExportOutcome(describeEmptyScope(), vi.fn())
    expect(toast.error).toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
