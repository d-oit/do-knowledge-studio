import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { CustomTypeDef } from '@/lib/studio/custom-types'

const settingsCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/settings')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'settings.customTypes.title': 'CATALOG ENTITY TYPES',
    'settings.customTypes.description': 'CATALOG CUSTOM TYPES DESCRIPTION',
    'settings.customTypes.unused': 'CATALOG UNUSED',
    'settings.customTypes.noteCount': (n: string) => `CATALOG ${n} NOTE(S)`,
    'settings.customTypes.removeAria': (label: string) => `CATALOG REMOVE TYPE ${label}`,
    'settings.customTypes.removeInUseTitle': 'CATALOG IN USE',
    'settings.customTypes.removeTitle': 'CATALOG REMOVE TYPE TITLE',
    'settings.customTypes.remove': 'CATALOG REMOVE',
    'settings.customTypes.removeFieldAria': (field: string, type: string) =>
      `CATALOG REMOVE FIELD ${field} FROM ${type}`,
    'settings.customTypes.newField': 'CATALOG NEW FIELD',
    'settings.customTypes.fieldPlaceholder': 'CATALOG FIELD PLACEHOLDER',
    'settings.customTypes.kind': 'CATALOG KIND',
    'settings.customTypes.addField': 'CATALOG ADD FIELD',
    'settings.customTypes.newType': 'CATALOG NEW TYPE',
    'settings.customTypes.typePlaceholder': 'CATALOG TYPE PLACEHOLDER',
    'settings.customTypes.colour': 'CATALOG COLOUR',
    'settings.customTypes.addType': 'CATALOG ADD TYPE',
    'settings.customTypes.error.maxTypes': (n: string) => `CATALOG MAX ${n} TYPES`,
    'settings.customTypes.error.invalidLabel': 'CATALOG INVALID LABEL',
    'settings.customTypes.error.inUse': (label: string) => `CATALOG ${label} IN USE`,
    'settings.customTypes.error.maxFields': (n: string) => `CATALOG MAX ${n} FIELDS`,
    'settings.customTypes.error.invalidFieldLabel': 'CATALOG INVALID FIELD LABEL',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = settingsCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { Plus: Icon, Tags: Icon, X: Icon }
})

const mockAddCustomEntityType = vi.fn<() => string | null>(() => 'source')
const mockRemoveCustomEntityType = vi.fn(() => true)
const mockAddCustomTypeField = vi.fn(() => ({ id: 'status' }))
const mockRemoveCustomTypeField = vi.fn()

const storeState = vi.hoisted(() => ({
  customEntityTypes: [] as CustomTypeDef[],
  entities: [] as unknown[],
}))

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      customEntityTypes: storeState.customEntityTypes,
      entities: storeState.entities,
      addCustomEntityType: mockAddCustomEntityType,
      removeCustomEntityType: mockRemoveCustomEntityType,
      addCustomTypeField: mockAddCustomTypeField,
      removeCustomTypeField: mockRemoveCustomTypeField,
    }),
}))

import { CustomTypesSettings } from './custom-types-settings'

const seedTypes = () => {
  storeState.customEntityTypes = [
    {
      id: 'source',
      label: 'Source',
      tone: 'sky',
      fields: [{ id: 'status', label: 'Status', kind: 'text' }],
    },
  ]
  storeState.entities = []
}

describe('CustomTypesSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAddCustomEntityType.mockReturnValue('source')
    mockRemoveCustomEntityType.mockReturnValue(true)
    mockAddCustomTypeField.mockReturnValue({ id: 'status' })
    seedTypes()
  })

  it('reads every label and placeholder from the settings catalog (plan 264 #21)', () => {
    settingsCopySentinels.active = true
    try {
      render(<CustomTypesSettings />)
      expect(screen.getByText('CATALOG ENTITY TYPES')).toBeDefined()
      expect(screen.getByText('CATALOG CUSTOM TYPES DESCRIPTION')).toBeDefined()
      expect(screen.getByText('CATALOG UNUSED')).toBeDefined()
      expect(screen.getByLabelText('CATALOG REMOVE TYPE Source')).toBeDefined()
      expect(screen.getByTitle('CATALOG REMOVE TYPE TITLE')).toBeDefined()
      expect(screen.getByLabelText('CATALOG REMOVE FIELD Status FROM Source')).toBeDefined()
      expect(screen.getByText('CATALOG NEW FIELD')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG FIELD PLACEHOLDER')).toBeDefined()
      expect(screen.getByText('CATALOG KIND')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG ADD FIELD' })).toBeDefined()
      expect(screen.getByText('CATALOG NEW TYPE')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG TYPE PLACEHOLDER')).toBeDefined()
      expect(screen.getByText('CATALOG COLOUR')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG ADD TYPE' })).toBeDefined()
    } finally {
      settingsCopySentinels.active = false
    }
  })

  it('reports validation errors from the catalog', () => {
    settingsCopySentinels.active = true
    mockAddCustomEntityType.mockReturnValueOnce(null)
    mockRemoveCustomEntityType.mockReturnValueOnce(false)
    try {
      render(<CustomTypesSettings />)
      fireEvent.change(screen.getByPlaceholderText('CATALOG TYPE PLACEHOLDER'), {
        target: { value: 'nope' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'CATALOG ADD TYPE' }))
      expect(screen.getByRole('alert')).toHaveTextContent('CATALOG INVALID LABEL')
      fireEvent.click(screen.getByLabelText('CATALOG REMOVE TYPE Source'))
      expect(screen.getByRole('alert')).toHaveTextContent('CATALOG source IN USE')
    } finally {
      settingsCopySentinels.active = false
    }
  })
})
