import { describe, expect, it } from 'vitest'
import type { CustomTypeField } from './custom-types'
import type { Entity } from './types'
import {
  MAX_PROPERTY_PREDICATES,
  PropertyPredicatesSchema,
  dateRangeForPreset,
  entityMatchesPropertyPredicates,
  parsePropertyDate,
  parsePropertyNumber,
  reconcilePropertyPredicates,
  sanitizePropertyPredicates,
  type PropertyPredicate,
} from './property-predicates'

const FIELDS: CustomTypeField[] = [
  { id: 'status', label: 'Status', kind: 'text' },
  { id: 'priority', label: 'Priority', kind: 'number' },
  { id: 'due', label: 'Due date', kind: 'date' },
  { id: 'spec', label: 'Spec', kind: 'url' },
]

const makeEntity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e1',
  name: 'Project Alpha',
  type: 'project-x',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T09:00:00.000Z',
  links: [],
  ...overrides,
})

const matches = (predicates: PropertyPredicate[], entity: Entity = makeEntity()): boolean =>
  entityMatchesPropertyPredicates(entity, predicates, FIELDS)

describe('sanitizePropertyPredicates', () => {
  it('returns an empty list for anything that is not an array', () => {
    expect(sanitizePropertyPredicates(undefined)).toEqual([])
    expect(sanitizePropertyPredicates('status=blocked')).toEqual([])
    expect(sanitizePropertyPredicates({ field: 'status' })).toEqual([])
  })

  it('keeps valid predicates and drops unknown operators and shapes', () => {
    const sanitized = sanitizePropertyPredicates([
      { field: 'status', op: 'equals', value: 'blocked' },
      { field: 'status', op: 'sounds-like', value: 'blocked' },
      { field: '9bad', op: 'equals', value: 'x' },
      { op: 'equals', value: 'x' },
      'status=blocked',
      { field: 'priority', op: 'greaterThan', value: '3' },
    ])
    expect(sanitized).toEqual([
      { field: 'status', op: 'equals', value: 'blocked' },
      { field: 'priority', op: 'greaterThan', value: '3' },
    ])
  })

  it('keeps one predicate per field, first occurrence wins', () => {
    const sanitized = sanitizePropertyPredicates([
      { field: 'status', op: 'equals', value: 'blocked' },
      { field: 'status', op: 'empty' },
    ])
    expect(sanitized).toEqual([{ field: 'status', op: 'equals', value: 'blocked' }])
  })

  it('caps the number of predicates', () => {
    const many = Array.from({ length: MAX_PROPERTY_PREDICATES + 5 }, (_, index) => ({
      field: `field-${index}`,
      op: 'empty',
    }))
    expect(sanitizePropertyPredicates(many)).toHaveLength(MAX_PROPERTY_PREDICATES)
  })

  it('never lets a corrupt stored filter reject the whole envelope', () => {
    // A filter is user chrome, not corpus: garbage must degrade to "no
    // predicate" rather than failing the persistence envelope.
    expect(PropertyPredicatesSchema.parse('garbage')).toEqual([])
    expect(PropertyPredicatesSchema.parse(null)).toEqual([])
    expect(PropertyPredicatesSchema.parse([{ field: 'status', op: 'equals', value: 'ok' }])).toEqual([
      { field: 'status', op: 'equals', value: 'ok' },
    ])
  })
})

describe('reconcilePropertyPredicates', () => {
  it('drops predicates whose field the active type does not declare', () => {
    const outcome = reconcilePropertyPredicates(
      [{ field: 'gone', op: 'equals', value: 'x' }],
      FIELDS,
    )
    expect(outcome.retained).toEqual([])
    expect(outcome.dropped).toEqual([
      { predicate: { field: 'gone', op: 'equals', value: 'x' }, reason: 'unknown-field' },
    ])
  })

  it('drops every predicate when no custom type is active', () => {
    const outcome = reconcilePropertyPredicates([{ field: 'status', op: 'empty' }], null)
    expect(outcome.retained).toEqual([])
    expect(outcome.dropped.map((entry) => entry.reason)).toEqual(['unknown-field'])
  })

  it('drops an operator the field kind does not support', () => {
    const outcome = reconcilePropertyPredicates(
      [{ field: 'priority', op: 'contains', value: '3' }],
      FIELDS,
    )
    expect(outcome.retained).toEqual([])
    expect(outcome.dropped[0]?.reason).toBe('operator-not-supported')
  })

  it('drops a value operator with no comparison value', () => {
    const outcome = reconcilePropertyPredicates(
      [
        { field: 'status', op: 'equals' },
        { field: 'due', op: 'between', value: '2026-03-01' },
      ],
      FIELDS,
    )
    expect(outcome.retained).toEqual([])
    expect(outcome.dropped.map((entry) => entry.reason)).toEqual(['missing-value', 'missing-value'])
  })

  it('keeps every valid predicate', () => {
    const predicates: PropertyPredicate[] = [
      { field: 'status', op: 'equals', value: 'blocked' },
      { field: 'priority', op: 'greaterOrEqual', value: '2' },
      { field: 'due', op: 'between', value: '2026-03-01', valueTo: '2026-03-31' },
      { field: 'spec', op: 'notEmpty' },
    ]
    const outcome = reconcilePropertyPredicates(predicates, FIELDS)
    expect(outcome).toEqual({ retained: predicates, dropped: [] })
  })
})

describe('text predicate semantics', () => {
  it('matches an exact value case-insensitively (select and boolean fields)', () => {
    const entity = makeEntity({ properties: { status: 'Blocked' } })
    expect(matches([{ field: 'status', op: 'equals', value: 'blocked' }], entity)).toBe(true)
    expect(matches([{ field: 'status', op: 'equals', value: 'unblocked' }], entity)).toBe(false)
    // Exact means exact: a prefix is not a match.
    expect(matches([{ field: 'status', op: 'equals', value: 'block' }], entity)).toBe(false)
    expect(matches([{ field: 'status', op: 'equals', value: 'true' }], makeEntity({
      properties: { status: 'true' },
    }))).toBe(true)
  })

  it('matches a substring with contains', () => {
    const entity = makeEntity({ properties: { status: 'unblocked' } })
    expect(matches([{ field: 'status', op: 'contains', value: 'BLOCK' }], entity)).toBe(true)
    expect(matches([{ field: 'status', op: 'contains', value: 'done' }], entity)).toBe(false)
  })

  it('treats absent, blank, and whitespace-only values as empty', () => {
    const blankPropertyMaps: (Record<string, string> | undefined)[] = [
      undefined,
      {},
      { status: '' },
      { status: '   ' },
    ]
    for (const properties of blankPropertyMaps) {
      const entity = makeEntity({ properties })
      expect(matches([{ field: 'status', op: 'empty' }], entity)).toBe(true)
      expect(matches([{ field: 'status', op: 'notEmpty' }], entity)).toBe(false)
    }
    const filled = makeEntity({ properties: { status: 'blocked' } })
    expect(matches([{ field: 'status', op: 'empty' }], filled)).toBe(false)
    expect(matches([{ field: 'status', op: 'notEmpty' }], filled)).toBe(true)
  })
})

describe('numeric predicate semantics', () => {
  it('parses numbers deterministically', () => {
    expect(parsePropertyNumber('3')).toBe(3)
    expect(parsePropertyNumber(' 3.5 ')).toBe(3.5)
    expect(parsePropertyNumber('-2')).toBe(-2)
    expect(parsePropertyNumber('')).toBeNull()
    expect(parsePropertyNumber(undefined)).toBeNull()
    expect(parsePropertyNumber('three')).toBeNull()
    expect(parsePropertyNumber('Infinity')).toBeNull()
    expect(parsePropertyNumber('0x10')).toBe(16)
  })

  it('compares with strict and inclusive boundaries', () => {
    const entity = makeEntity({ properties: { priority: '3' } })
    expect(matches([{ field: 'priority', op: 'greaterThan', value: '2' }], entity)).toBe(true)
    expect(matches([{ field: 'priority', op: 'greaterThan', value: '3' }], entity)).toBe(false)
    expect(matches([{ field: 'priority', op: 'greaterOrEqual', value: '3' }], entity)).toBe(true)
    expect(matches([{ field: 'priority', op: 'lessThan', value: '3' }], entity)).toBe(false)
    expect(matches([{ field: 'priority', op: 'lessOrEqual', value: '3' }], entity)).toBe(true)
    expect(matches([{ field: 'priority', op: 'equals', value: '3' }], entity)).toBe(true)
    expect(matches([{ field: 'priority', op: 'equals', value: '3.0' }], entity)).toBe(true)
  })

  it('never matches a numeric predicate against a non-numeric or blank value', () => {
    const unusable: (Record<string, string> | undefined)[] = [
      undefined,
      {},
      { priority: 'high' },
      { priority: '' },
    ]
    for (const properties of unusable) {
      const entity = makeEntity({ properties })
      expect(matches([{ field: 'priority', op: 'lessThan', value: '10' }], entity)).toBe(false)
      expect(matches([{ field: 'priority', op: 'greaterThan', value: '0' }], entity)).toBe(false)
    }
  })
})

describe('date predicate semantics', () => {
  it('parses date-only values as local calendar days, in any timezone', () => {
    const parsed = parsePropertyDate('2026-03-15')
    expect(parsed?.getFullYear()).toBe(2026)
    expect(parsed?.getMonth()).toBe(2)
    expect(parsed?.getDate()).toBe(15)
    expect(parsed?.getHours()).toBe(0)
    expect(parsePropertyDate('')).toBeNull()
    expect(parsePropertyDate(undefined)).toBeNull()
    expect(parsePropertyDate('not-a-date')).toBeNull()
  })

  it('rejects a date-only value that is not a real calendar day', () => {
    // `new Date('2026-02-31')` would roll into March, so an impossible stored
    // date would silently compare as a real one.
    expect(parsePropertyDate('2026-02-31')).toBeNull()
    expect(parsePropertyDate('2026-13-01')).toBeNull()
    expect(parsePropertyDate('2026-09-31')).toBeNull()
  })

  it('treats equal calendar days as equal even when one side carries a time', () => {
    const entity = makeEntity({ properties: { due: '2026-03-15' } })
    expect(matches([{ field: 'due', op: 'equals', value: '2026-03-15' }], entity)).toBe(true)
    expect(matches([{ field: 'due', op: 'equals', value: '2026-03-16' }], entity)).toBe(false)
  })

  it('orders strictly for before and after', () => {
    const entity = makeEntity({ properties: { due: '2026-03-15' } })
    expect(matches([{ field: 'due', op: 'before', value: '2026-03-16' }], entity)).toBe(true)
    expect(matches([{ field: 'due', op: 'before', value: '2026-03-15' }], entity)).toBe(false)
    expect(matches([{ field: 'due', op: 'after', value: '2026-03-14' }], entity)).toBe(true)
    expect(matches([{ field: 'due', op: 'after', value: '2026-03-15' }], entity)).toBe(false)
  })

  it('orders before and after by calendar day, whichever side carries a time', () => {
    // Same calendar day on both sides is neither before nor after, so a stored
    // timestamp must not slip past a date-only bound just because it is later
    // in the clock day.
    const lateOnBoundDay = makeEntity({ properties: { due: '2026-03-15T09:00:00' } })
    expect(matches([{ field: 'due', op: 'after', value: '2026-03-15' }], lateOnBoundDay)).toBe(false)
    expect(matches([{ field: 'due', op: 'before', value: '2026-03-15' }], lateOnBoundDay)).toBe(false)

    // A date-only stored value against a same-day timestamp bound is the same
    // calendar day too: not before it.
    const dateOnly = makeEntity({ properties: { due: '2026-03-15' } })
    expect(matches([{ field: 'due', op: 'before', value: '2026-03-15T09:00:00' }], dateOnly)).toBe(false)

    // Neighbouring days still order strictly in both directions.
    expect(matches([{ field: 'due', op: 'after', value: '2026-03-14' }], lateOnBoundDay)).toBe(true)
    expect(matches([{ field: 'due', op: 'before', value: '2026-03-16' }], lateOnBoundDay)).toBe(true)
  })

  it('includes both ends of a range at day granularity', () => {
    const first = makeEntity({ properties: { due: '2026-03-01' } })
    const last = makeEntity({ properties: { due: '2026-03-31' } })
    const outside = makeEntity({ properties: { due: '2026-04-01' } })
    const range: PropertyPredicate[] = [
      { field: 'due', op: 'between', value: '2026-03-01', valueTo: '2026-03-31' },
    ]
    expect(matches(range, first)).toBe(true)
    expect(matches(range, last)).toBe(true)
    expect(matches(range, outside)).toBe(false)
  })

  it('ends a range on the real last instant of a DST transition day', () => {
    // 2026-03-29 is the 23-hour day DST starts on (Europe/Berlin): a fixed
    // 24-hour day reaches an hour into the next one and matches a record that
    // is not due yet. 2026-10-25 is the 25-hour day DST ends on, where the same
    // arithmetic stops an hour early and hides a record due that evening.
    const springForward: PropertyPredicate[] = [
      { field: 'due', op: 'between', value: '2026-03-29', valueTo: '2026-03-29' },
    ]
    const fallBack: PropertyPredicate[] = [
      { field: 'due', op: 'between', value: '2026-10-25', valueTo: '2026-10-25' },
    ]
    const dueOn = (value: string) => makeEntity({ properties: { due: value } })

    expect(matches(springForward, dueOn('2026-03-29T12:00:00'))).toBe(true)
    expect(matches(springForward, dueOn('2026-03-30T00:30:00'))).toBe(false)
    expect(matches(fallBack, dueOn('2026-10-25T23:30:00'))).toBe(true)
    expect(matches(fallBack, dueOn('2026-10-26T00:30:00'))).toBe(false)
  })

  it('never matches a date predicate against a missing or unparsable value', () => {
    const unusable: (Record<string, string> | undefined)[] = [
      undefined,
      {},
      { due: '' },
      { due: 'someday' },
    ]
    for (const properties of unusable) {
      const entity = makeEntity({ properties })
      expect(matches([{ field: 'due', op: 'before', value: '2030-01-01' }], entity)).toBe(false)
      expect(matches([{ field: 'due', op: 'after', value: '2000-01-01' }], entity)).toBe(false)
    }
  })

  it('counts only absent and blank values as empty, not unparsable text', () => {
    const blankPropertyMaps: (Record<string, string> | undefined)[] = [
      undefined,
      {},
      { due: '' },
      { due: '  ' },
    ]
    for (const properties of blankPropertyMaps) {
      const entity = makeEntity({ properties })
      expect(matches([{ field: 'due', op: 'empty' }], entity)).toBe(true)
      expect(matches([{ field: 'due', op: 'notEmpty' }], entity)).toBe(false)
    }
    const unparsable = makeEntity({ properties: { due: 'someday' } })
    expect(matches([{ field: 'due', op: 'empty' }], unparsable)).toBe(false)
    expect(matches([{ field: 'due', op: 'notEmpty' }], unparsable)).toBe(true)
  })

  it('builds the this-month preset as the first and last day of the month', () => {
    expect(dateRangeForPreset('this-month', new Date(2026, 1, 17))).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(dateRangeForPreset('this-month', new Date(2026, 1, 1))).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
    // Leap year and a month-end day both stay inside the month.
    expect(dateRangeForPreset('this-month', new Date(2028, 1, 29))).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    })
    expect(dateRangeForPreset('today', new Date(2026, 2, 9, 23, 30))).toEqual({
      from: '2026-03-09',
      to: '2026-03-09',
    })
  })
})

describe('combined predicates', () => {
  it('requires every retained predicate to match (AND)', () => {
    const unblockedDueThisMonth = makeEntity({
      properties: { status: 'unblocked', due: '2026-03-18' },
    })
    const predicates: PropertyPredicate[] = [
      { field: 'status', op: 'equals', value: 'unblocked' },
      { field: 'due', op: 'between', value: '2026-03-01', valueTo: '2026-03-31' },
    ]
    expect(matches(predicates, unblockedDueThisMonth)).toBe(true)
    expect(
      matches(predicates, makeEntity({ properties: { status: 'blocked', due: '2026-03-18' } })),
    ).toBe(false)
    expect(
      matches(predicates, makeEntity({ properties: { status: 'unblocked', due: '2026-04-18' } })),
    ).toBe(false)
  })

  it('ignores a predicate naming a field the given list does not declare', () => {
    // Callers reconcile first; this guard keeps a stale predicate from being
    // the reason a record disappears if one ever reaches the matcher.
    const entity = makeEntity({ properties: { status: 'blocked' } })
    expect(
      entityMatchesPropertyPredicates(entity, [{ field: 'gone', op: 'equals', value: 'x' }], FIELDS),
    ).toBe(true)
  })

  it('matches everything when no predicate is active', () => {
    expect(matches([])).toBe(true)
    expect(entityMatchesPropertyPredicates(makeEntity(), [], null)).toBe(true)
  })
})
