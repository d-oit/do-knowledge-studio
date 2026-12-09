import { describe, it, expect } from 'vitest'
import {
  MAX_CUSTOM_TYPE_FIELDS,
  MAX_CUSTOM_TYPE_LABEL,
  MAX_CUSTOM_TYPES,
  MAX_ENTITY_PROPERTIES,
  customTypeFieldId,
  customTypeId,
  sanitizeCustomTypeFields,
  sanitizeCustomTypes,
  sanitizeEntityProperties,
  toEntityTypeDef,
} from './custom-types'

describe('customTypeId', () => {
  it('derives a lowercase dashed id', () => {
    expect(customTypeId('Decision Record')).toBe('decision-record')
    expect(customTypeId('  Source!  ')).toBe('source')
  })

  it('strips characters that are not allowed in a stored id', () => {
    expect(customTypeId('Café note')).toBe('cafe-note')
    expect(customTypeId('Δelta')).toBe('elta')
  })

  it('returns an empty string when nothing survives', () => {
    expect(customTypeId('!!!')).toBe('')
  })
})

describe('sanitizeCustomTypes', () => {
  it('drops entries that fail validation and keeps valid ones', () => {
    const result = sanitizeCustomTypes([
      { id: 'source', label: 'Source', tone: 'sky' },
      { id: 'Bad Id', label: 'Bad', tone: 'sky' },
      { id: 'memo', label: '', tone: 'clay' },
      { id: 'sprint', label: 'Sprint', tone: 'purple' },
    ])
    expect(result).toEqual([{ id: 'source', label: 'Source', tone: 'sky', fields: [] }])
  })

  it('rejects built-in ids and duplicates', () => {
    const result = sanitizeCustomTypes([
      { id: 'note', label: 'Note', tone: 'sky' },
      { id: 'source', label: 'Source', tone: 'sky' },
      { id: 'source', label: 'Duplicate', tone: 'clay' },
    ])
    expect(result).toEqual([{ id: 'source', label: 'Source', tone: 'sky', fields: [] }])
  })

  it('caps the list and ignores non-arrays', () => {
    const many = Array.from({ length: MAX_CUSTOM_TYPES + 3 }, (_, index) => ({
      id: `type-${index}`,
      label: `Type ${index}`,
      tone: 'sage',
    }))
    expect(sanitizeCustomTypes(many)).toHaveLength(MAX_CUSTOM_TYPES)
    expect(sanitizeCustomTypes('nope')).toEqual([])
    expect(sanitizeCustomTypes(null)).toEqual([])
  })

  it('enforces the label limit', () => {
    const result = sanitizeCustomTypes([
      { id: 'long', label: 'x'.repeat(MAX_CUSTOM_TYPE_LABEL + 1), tone: 'sage' },
    ])
    expect(result).toEqual([])
  })

  it('keeps declared fields and drops invalid ones', () => {
    const result = sanitizeCustomTypes([
      {
        id: 'source',
        label: 'Source',
        tone: 'sky',
        fields: [
          { id: 'status', label: 'Status', kind: 'text' },
          { id: 'Bad Id', label: 'Bad', kind: 'text' },
          { id: 'status', label: 'Duplicate', kind: 'number' },
        ],
      },
    ])
    expect(result).toEqual([
      {
        id: 'source',
        label: 'Source',
        tone: 'sky',
        fields: [{ id: 'status', label: 'Status', kind: 'text' }],
      },
    ])
  })
})

describe('toEntityTypeDef', () => {
  it('maps a tone to existing theme token classes', () => {
    expect(toEntityTypeDef({ id: 'source', label: 'Source', tone: 'sky', fields: [] })).toEqual({
      id: 'source',
      label: 'Source',
      color: 'sky',
      bg: 'bg-sky/15',
      text: 'text-sky-deep',
      dot: 'bg-sky',
    })
  })
})

describe('custom type fields', () => {
  it('derives a field id from a label', () => {
    expect(customTypeFieldId('Due Date')).toBe('due-date')
    expect(customTypeFieldId('!!!')).toBe('')
  })

  it('dedupes and caps field lists', () => {
    const many = Array.from({ length: MAX_CUSTOM_TYPE_FIELDS + 2 }, (_, index) => ({
      id: `field-${index}`,
      label: `Field ${index}`,
      kind: 'text',
    }))
    expect(sanitizeCustomTypeFields(many)).toHaveLength(MAX_CUSTOM_TYPE_FIELDS)
    expect(sanitizeCustomTypeFields('nope')).toEqual([])
  })
})

describe('sanitizeEntityProperties', () => {
  it('keeps string values and drops the rest', () => {
    expect(
      sanitizeEntityProperties({ status: 'active', count: 3, empty: '', ok: 'yes' }),
    ).toEqual({ status: 'active', ok: 'yes' })
  })

  it('caps entries and rejects non-objects', () => {
    const big: Record<string, string> = {}
    for (let index = 0; index < MAX_ENTITY_PROPERTIES + 5; index += 1) {
      big[`field-${index}`] = 'value'
    }
    expect(Object.keys(sanitizeEntityProperties(big))).toHaveLength(MAX_ENTITY_PROPERTIES)
    expect(sanitizeEntityProperties(null)).toEqual({})
    expect(sanitizeEntityProperties([])).toEqual({})
  })
})
