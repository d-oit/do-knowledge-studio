import { describe, expect, it } from 'vitest'
import type { Claim, Entity } from '@/lib/studio/types'
import type { CustomTypeDef } from '@/lib/studio/custom-types'
import {
  TIMELINE_CREATED_OPTION_ID,
  TIMELINE_UPDATED_OPTION_ID,
  buildTimelineGroups,
  buildTimelinePlan,
  listTimelineDateOptions,
  resolveTimelineDateSource,
  timelinePropertyOptionId,
} from './timeline-helpers'

const PROJECT_TYPE: CustomTypeDef = {
  id: 'project-x',
  label: 'Project',
  tone: 'sky',
  fields: [
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'due', label: 'Due date', kind: 'date' },
  ],
}

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Alpha',
  type: 'project-x',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-01-05T09:00:00.000Z',
  updatedAt: '2026-02-10T09:00:00.000Z',
  links: [],
  ...overrides,
})

const makeClaim = (overrides: Partial<Claim> = {}): Claim => ({
  id: 'c1',
  entityId: 'e1',
  statement: 'A claim',
  confidence: 0.7,
  verification: 'unverified',
  createdAt: '2026-01-05T10:00:00.000Z',
  ...overrides,
})

describe('timeline date options', () => {
  it('offers created and updated for every corpus', () => {
    expect(listTimelineDateOptions(null).map((option) => option.id)).toEqual([
      TIMELINE_CREATED_OPTION_ID,
      TIMELINE_UPDATED_OPTION_ID,
    ])
  })

  it('offers one option per date-kind field of the active custom type', () => {
    const options = listTimelineDateOptions(PROJECT_TYPE)
    expect(options.map((option) => option.id)).toEqual([
      TIMELINE_CREATED_OPTION_ID,
      TIMELINE_UPDATED_OPTION_ID,
      timelinePropertyOptionId('due'),
    ])
    expect(options[2]?.field?.label).toBe('Due date')
    // A text field is not a date source.
    expect(options.some((option) => option.id === timelinePropertyOptionId('status'))).toBe(false)
  })
})

describe('resolveTimelineDateSource', () => {
  it('returns the requested option while it still exists', () => {
    const resolved = resolveTimelineDateSource(timelinePropertyOptionId('due'), PROJECT_TYPE)
    expect(resolved.fellBack).toBe(false)
    expect(resolved.option.source).toEqual({ kind: 'property', typeId: 'project-x', fieldId: 'due' })
  })

  it('falls back to created when the field or the type went away', () => {
    for (const [optionId, typeDef] of [
      [timelinePropertyOptionId('due'), null],
      [timelinePropertyOptionId('deleted'), PROJECT_TYPE],
    ] as const) {
      const resolved = resolveTimelineDateSource(optionId, typeDef)
      expect(resolved.fellBack).toBe(true)
      expect(resolved.option.id).toBe(TIMELINE_CREATED_OPTION_ID)
    }
  })
})

describe('buildTimelinePlan', () => {
  it('dates entity markers from createdAt by default', () => {
    const plan = buildTimelinePlan([makeEntity()], [])
    expect(plan.undated).toEqual([])
    expect(plan.groups).toHaveLength(1)
    expect(plan.groups[0]?.month.getMonth()).toBe(0)
    expect(plan.groups[0]?.days[0]?.items[0]).toMatchObject({
      kind: 'entity',
      id: 'e1',
      dateSource: 'entry-created',
    })
  })

  it('dates entity markers from updatedAt without mutating the entity', () => {
    const entity = makeEntity()
    const snapshot = structuredClone(entity)
    const plan = buildTimelinePlan([entity], [], { dateSource: { kind: 'updated' } })
    expect(plan.groups[0]?.month.getMonth()).toBe(1)
    expect(plan.groups[0]?.days[0]?.items[0]?.dateSource).toBe('entry-updated')
    expect(entity).toEqual(snapshot)
  })

  it('dates entity markers from the selected property as a local calendar day', () => {
    const entity = makeEntity({ properties: { due: '2026-03-15' } })
    const plan = buildTimelinePlan([entity], [], {
      dateSource: { kind: 'property', typeId: 'project-x', fieldId: 'due' },
    })
    const item = plan.groups[0]?.days[0]?.items[0]
    expect(item?.dateSource).toBe('property')
    expect(item?.date.getMonth()).toBe(2)
    expect(item?.date.getDate()).toBe(15)
    expect(item?.date.getHours()).toBe(0)
  })

  it('collects entities without the selected date instead of dropping them', () => {
    const dated = makeEntity({ id: 'a', properties: { due: '2026-03-15' } })
    const missing = makeEntity({ id: 'b' })
    const blank = makeEntity({ id: 'c', properties: { due: '   ' } })
    const unparsable = makeEntity({ id: 'd', properties: { due: 'someday' } })
    const otherType = makeEntity({ id: 'e', type: 'note', properties: { due: '2026-03-15' } })
    const plan = buildTimelinePlan([dated, missing, blank, unparsable, otherType], [], {
      dateSource: { kind: 'property', typeId: 'project-x', fieldId: 'due' },
    })
    expect(plan.groups.flatMap((group) => group.days.flatMap((day) => day.items)).map((item) => item.id)).toEqual([
      'a',
    ])
    expect(plan.undated.map((item) => item.id).sort()).toEqual(['b', 'c', 'd', 'e'])
    expect(plan.undated.every((item) => item.kind === 'entity')).toBe(true)
  })

  it('keeps claim timestamps distinct from the selected entity date', () => {
    const entity = makeEntity({ properties: { due: '2026-03-15' } })
    const claim = makeClaim({ createdAt: '2026-05-20T12:00:00.000Z' })
    const plan = buildTimelinePlan([entity], [claim], {
      dateSource: { kind: 'property', typeId: 'project-x', fieldId: 'due' },
    })
    const items = plan.groups.flatMap((group) => group.days.flatMap((day) => day.items))
    const claimItem = items.find((item) => item.kind === 'claim')
    expect(claimItem?.dateSource).toBe('claim-created')
    expect(claimItem?.date.getMonth()).toBe(4)
    expect(claimItem?.entityId).toBe('e1')
  })

  it('still places a claim whose owning entity has no selected date', () => {
    const entity = makeEntity({ id: 'e1', properties: {} })
    const claim = makeClaim({ createdAt: '2026-05-20T12:00:00.000Z' })
    const plan = buildTimelinePlan([entity], [claim], {
      dateSource: { kind: 'property', typeId: 'project-x', fieldId: 'due' },
    })
    expect(plan.undated.map((item) => item.id)).toEqual(['e1'])
    expect(plan.groups).toHaveLength(1)
  })

  it('keeps buildTimelineGroups as the group-only view of the same plan', () => {
    const entities = [makeEntity(), makeEntity({ id: 'e2', properties: { due: '2026-04-02' } })]
    const options = { dateSource: { kind: 'property', typeId: 'project-x', fieldId: 'due' } } as const
    expect(buildTimelineGroups(entities, [], options)).toEqual(buildTimelinePlan(entities, [], options).groups)
  })

  it('skips an entity whose createdAt is unparsable under the created source', () => {
    const plan = buildTimelinePlan([makeEntity({ createdAt: 'not-a-date' })], [])
    expect(plan.groups).toEqual([])
    expect(plan.undated).toEqual([])
  })
})
