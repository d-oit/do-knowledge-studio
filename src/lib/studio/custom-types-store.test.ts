import { describe, it, expect } from 'vitest'
import { useStudioStore } from './store'
import { installStoreCoverageHooks } from './store-coverage-support'
import { resetCustomEntityTypes, getEntityTypeDefs, getEntityTypeMeta } from './entity-types'
import type { Entity } from './types'
import type { ValidatedGraph } from './schema'
import { MAX_CUSTOM_TYPES } from './custom-types'

installStoreCoverageHooks()

describe('custom entity types', () => {
  it('adds a type, registers it, and exposes its meta', () => {
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    expect(id).toBe('source')
    expect(useStudioStore.getState().customEntityTypes).toEqual([
      { id: 'source', label: 'Source', tone: 'sky', fields: [], createdAt: expect.any(String) },
    ])
    expect(getEntityTypeMeta('source').label).toBe('Source')
    expect(getEntityTypeDefs().some((def) => def.id === 'source')).toBe(true)
  })

  it('de-duplicates ids derived from similar labels', () => {
    useStudioStore.getState().addCustomEntityType('Decision', 'clay')
    const second = useStudioStore.getState().addCustomEntityType('Decision', 'sage')
    expect(second).toBe('decision-2')
    expect(useStudioStore.getState().customEntityTypes).toHaveLength(2)
  })

  it('rejects blank labels and a full list', () => {
    expect(useStudioStore.getState().addCustomEntityType('   ')).toBeNull()
    expect(useStudioStore.getState().addCustomEntityType('!!!')).toBeNull()
    for (let index = 0; index < MAX_CUSTOM_TYPES; index += 1) {
      useStudioStore.getState().addCustomEntityType(`Type ${index}`, 'saffron')
    }
    expect(useStudioStore.getState().customEntityTypes).toHaveLength(MAX_CUSTOM_TYPES)
    expect(useStudioStore.getState().addCustomEntityType('One more')).toBeNull()
  })

  it('removes an unused type and unregisters it', () => {
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    expect(id).not.toBeNull()
    expect(useStudioStore.getState().removeCustomEntityType(id as string)).toBe(true)
    expect(useStudioStore.getState().customEntityTypes).toEqual([])
    expect(getEntityTypeDefs().some((def) => def.id === 'source')).toBe(false)
  })

  it('refuses to remove a type that is in use', () => {
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    useStudioStore.getState().saveEntity({
      id: 'e-source',
      name: 'A source',
      type: id as string,
      description: '',
      content: '',
      tags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      links: [],
    })
    expect(useStudioStore.getState().removeCustomEntityType(id as string)).toBe(false)
    expect(useStudioStore.getState().customEntityTypes).toHaveLength(1)
  })

  it('ignores removal of an unknown id', () => {
    expect(useStudioStore.getState().removeCustomEntityType('missing')).toBe(false)
  })

  it('adds and removes fields on a type', () => {
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    expect(id).toBe('source')
    const fieldId = useStudioStore.getState().addCustomTypeField(id as string, 'Status', 'text')
    expect(fieldId).toBe('status')
    expect(useStudioStore.getState().customEntityTypes[0].fields).toEqual([
      { id: 'status', label: 'Status', kind: 'text' },
    ])
    expect(useStudioStore.getState().removeCustomTypeField(id as string, 'status')).toBe(true)
    expect(useStudioStore.getState().customEntityTypes[0].fields).toEqual([])
  })

  it('rejects blank or duplicate field labels and unknown types', () => {
    expect(useStudioStore.getState().addCustomTypeField('missing', 'Status')).toBeNull()
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    expect(useStudioStore.getState().addCustomTypeField(id as string, '   ')).toBeNull()
    expect(useStudioStore.getState().removeCustomTypeField(id as string, 'missing')).toBe(false)
  })

  it('rejects labels whose derived id cannot start with a letter', () => {
    // `customTypeId('123')` is `'123'`, which `CustomTypeFieldSchema` rejects:
    // storing it would drop the type on the next reload and orphan its values.
    expect(useStudioStore.getState().addCustomEntityType('123')).toBeNull()
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    expect(useStudioStore.getState().addCustomTypeField(id as string, '2024')).toBeNull()
    expect(useStudioStore.getState().customEntityTypes[0].fields).toEqual([])
  })

  it('restores custom types and the registry when an import fails', () => {
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    const entity: Entity = {
      id: 'e-rollback',
      name: 'Rollback',
      type: 'note',
      description: '',
      content: '',
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      links: [],
    }
    // A throwing getter makes `corpusPatch` fail after the registry already
    // synced the imported types, exercising the rollback path.
    const poisonedGraph = {}
    Object.defineProperty(poisonedGraph, 'edges', {
      get(): never {
        throw new Error('boom')
      },
    })
    const result = useStudioStore.getState().importWithRollback([entity], [], {
      graph: poisonedGraph as unknown as ValidatedGraph,
      customEntityTypes: [{ id: 'intruder', label: 'Intruder', tone: 'clay', fields: [] }],
    })
    expect(result.success).toBe(false)
    expect(useStudioStore.getState().customEntityTypes.map((def) => def.id)).toEqual([id])
    expect(getEntityTypeDefs().some((def) => def.id === 'intruder')).toBe(false)
    expect(getEntityTypeDefs().some((def) => def.id === id)).toBe(true)
  })
  it('clears the registry between tests through the shared hook', () => {
    resetCustomEntityTypes()
    expect(getEntityTypeDefs().some((def) => def.id === 'source')).toBe(false)
  })
})
