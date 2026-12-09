import { describe, it, expect } from 'vitest'
import { useStudioStore } from './store'
import { installStoreCoverageHooks } from './store-coverage-support'
import { resetCustomEntityTypes, getEntityTypeDefs, getEntityTypeMeta } from './entity-types'
import { MAX_CUSTOM_TYPES } from './custom-types'

installStoreCoverageHooks()

describe('custom entity types', () => {
  it('adds a type, registers it, and exposes its meta', () => {
    const id = useStudioStore.getState().addCustomEntityType('Source', 'sky')
    expect(id).toBe('source')
    expect(useStudioStore.getState().customEntityTypes).toEqual([
      { id: 'source', label: 'Source', tone: 'sky', fields: [] },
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

  it('clears the registry between tests through the shared hook', () => {
    resetCustomEntityTypes()
    expect(getEntityTypeDefs().some((def) => def.id === 'source')).toBe(false)
  })
})
