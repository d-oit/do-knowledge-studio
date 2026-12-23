import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

const editorCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/editor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/editor')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'editor.advanced.title': 'CATALOG METADATA TITLE',
    'editor.advanced.description': 'CATALOG METADATA DESCRIPTION',
    'editor.advanced.sourceUrl': 'CATALOG SOURCE URL',
    'editor.advanced.sourceUrlPlaceholder': 'CATALOG URL PLACEHOLDER',
    'editor.advanced.aliases': 'CATALOG ALIASES',
    'editor.advanced.aliasesHint': 'CATALOG ALIASES HINT',
    'editor.advanced.aliasesPlaceholder': 'CATALOG ALIASES PLACEHOLDER',
    'editor.advanced.addAlias': 'CATALOG ADD ALIAS',
    'editor.advanced.removeAlias': (alias: string) => `CATALOG REMOVE ALIAS ${alias}`,
    'editor.properties.fieldsHeading': (label: string) => `CATALOG ${label} FIELDS`,
    'editor.properties.placeholder': (label: string) => `CATALOG ENTER ${label}`,
    'editor.template.toggle': 'CATALOG TEMPLATE TOGGLE',
    'editor.preview.empty': 'CATALOG PREVIEW EMPTY',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) => {
      const override = editorCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
      if (typeof override === 'function') return override(...args)
      if (override !== undefined) return override
      return actual.translate(key as never, ...args)
    },
  }
})

vi.mock('react-markdown', () => ({
  default: ({ children }: { children?: ReactNode }) => <div data-testid="markdown">{children}</div>,
}))

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      customEntityTypes: [
        { id: 'source', label: 'Source', tone: 'sky', fields: [{ id: 'status', label: 'Status', kind: 'text' }] },
      ],
    }),
}))

import { EditorAdvancedFields } from './editor-advanced-fields'
import { EditorPreview } from './editor-preview'
import { EditorTemplatePicker } from './editor-template-picker'

describe('editor subcomponents catalog copy (plan 264 #21)', () => {
  it('reads advanced metadata, properties, preview and template copy from the editor catalog', () => {
    editorCopySentinels.active = true
    try {
      render(
        <EditorAdvancedFields
          sourceUrl=""
          onSourceUrlChange={vi.fn()}
          aliases={['Brain']}
          onAliasesChange={vi.fn()}
          entityType="source"
          properties={{}}
          onPropertiesChange={vi.fn()}
        />,
      )
      expect(screen.getByText('CATALOG METADATA TITLE')).toBeDefined()
      expect(screen.getByText('CATALOG METADATA DESCRIPTION')).toBeDefined()
      expect(screen.getByText('CATALOG SOURCE URL')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG URL PLACEHOLDER')).toBeDefined()
      expect(screen.getByText('CATALOG ALIASES')).toBeDefined()
      expect(screen.getByText('CATALOG ALIASES HINT')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG ALIASES PLACEHOLDER')).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG ADD ALIAS' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'CATALOG REMOVE ALIAS Brain' })).toBeDefined()
      expect(screen.getByText('CATALOG Source FIELDS')).toBeDefined()
      expect(screen.getByPlaceholderText('CATALOG ENTER status')).toBeDefined()

      render(<EditorTemplatePicker draftType="note" onApply={vi.fn()} />)
      expect(screen.getByRole('button', { name: /CATALOG TEMPLATE TOGGLE/ })).toBeDefined()

      render(<EditorPreview content="" />)
      expect(screen.getByTestId('markdown')).toHaveTextContent('CATALOG PREVIEW EMPTY')
    } finally {
      editorCopySentinels.active = false
    }
  })
})
