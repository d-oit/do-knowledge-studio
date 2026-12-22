import { describe, it, expect, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const I = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return {
    Circle: I,
    GitFork: I,
    Layers: I,
    Focus: I,
    Camera: I,
    GitCompare: I,
    History: I,
    Trash2: I,
    RotateCcw: I,
    RotateCw: I,
    Download: I,
    MoreHorizontal: I,
    Sliders: I,
    CheckCircle2: I,
    HelpCircle: I,
  }
})

vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <span role="tooltip">{children}</span>
  ),
}))

vi.mock('@/lib/i18n/messages/graph', () => {
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'graph.toolbar.ariaLabel': 'CATALOG TOOLBAR',
    'graph.toolbar.layoutGroup': 'CATALOG LAYOUT GROUP',
    'graph.layout.force': 'CATALOG FORCE',
    'graph.layout.circular': 'CATALOG CIRCULAR',
    'graph.layout.hierarchical': 'CATALOG HIERARCHICAL',
    'graph.queries.toggle': 'CATALOG QUERIES',
    'graph.queries.toggleHelp': 'CATALOG QUERIES HELP',
    'graph.toolbar.focus.label': 'CATALOG FOCUS',
    'graph.toolbar.focus.help': 'CATALOG FOCUS HELP',
    'graph.verified.toggle': 'CATALOG VERIFIED',
    'graph.verified.toggleHelp': 'CATALOG VERIFIED HELP',
    'graph.toolbar.save.label': 'CATALOG SAVE',
    'graph.toolbar.save.help': 'CATALOG SAVE HELP',
    'graph.toolbar.restore.label': 'CATALOG RESTORE',
    'graph.toolbar.restore.help': 'CATALOG RESTORE HELP',
    'graph.toolbar.compare.label': 'CATALOG COMPARE',
    'graph.toolbar.compare.help': 'CATALOG COMPARE HELP',
    'graph.toolbar.clear.label': 'CATALOG CLEAR',
    'graph.toolbar.clear.help': 'CATALOG CLEAR HELP',
    'graph.toolbar.noSnapshot': 'CATALOG NO SNAPSHOT',
    'graph.toolbar.more.label': 'CATALOG MORE',
    'graph.toolbar.undo.label': 'CATALOG UNDO',
    'graph.toolbar.undo.help': 'CATALOG UNDO HELP',
    'graph.toolbar.redo.label': 'CATALOG REDO',
    'graph.toolbar.redo.help': 'CATALOG REDO HELP',
    'graph.toolbar.exportPng.label': 'CATALOG EXPORT PNG',
    'graph.toolbar.exportPng.help': 'CATALOG EXPORT PNG HELP',
    'graph.toolbar.counts': (...args: string[]) => `CATALOG COUNTS ${args.join('/')}`,
  }
  return {
    translate: (key: string, ...args: string[]) => {
      const override = overrides[key]
      if (typeof override === 'function') return override(...args)
      return override ?? key
    },
  }
})

import { GraphToolbar } from './graph-toolbar'
import type { GraphToolbarProps } from './graph-toolbar'

const baseProps = (overrides: Partial<GraphToolbarProps> = {}): GraphToolbarProps => ({
  layout: 'force',
  onLayoutChange: vi.fn(),
  focusMode: false,
  onToggleFocusMode: vi.fn(),
  verifiedOnly: false,
  onToggleVerifiedOnly: vi.fn(),
  onSaveSnapshot: vi.fn(),
  onRestoreSnapshot: vi.fn(),
  onClearSnapshot: vi.fn(),
  onCompareSnapshot: vi.fn(),
  hasSnapshot: false,
  showMore: false,
  onToggleShowMore: vi.fn(),
  canUndo: true,
  canRedo: true,
  onUndo: vi.fn(),
  onRedo: vi.fn(),
  onExportPng: vi.fn(),
  nodeCount: 3,
  edgeCount: 1,
  queriesOpen: false,
  onToggleQueries: vi.fn(),
  activeFilterCount: 0,
  ...overrides,
})

describe('GraphToolbar catalog copy (plan 264 #21)', () => {
  it('renders every visible label and help text from the catalog', () => {
    render(<GraphToolbar {...baseProps()} />)

    expect(screen.getByRole('toolbar', { name: 'CATALOG TOOLBAR' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'CATALOG LAYOUT GROUP' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG FORCE' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG CIRCULAR' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG HIERARCHICAL' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG QUERIES' })).toBeDefined()
    expect(screen.getByText('CATALOG QUERIES HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG FOCUS' })).toBeDefined()
    expect(screen.getByText('CATALOG FOCUS HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG VERIFIED' })).toBeDefined()
    expect(screen.getByText('CATALOG VERIFIED HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG SAVE' })).toBeDefined()
    expect(screen.getByText('CATALOG SAVE HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG RESTORE' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG COMPARE' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG CLEAR' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG MORE' })).toBeDefined()
    expect(screen.getAllByText('CATALOG NO SNAPSHOT')).toHaveLength(3)
    expect(screen.getByText('CATALOG COUNTS 3/1')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'CATALOG UNDO' })).toBeNull()
  })

  it('renders snapshot and more-controls help texts from the catalog', () => {
    render(<GraphToolbar {...baseProps({ hasSnapshot: true, showMore: true })} />)

    expect(screen.getByText('CATALOG RESTORE HELP')).toBeDefined()
    expect(screen.getByText('CATALOG COMPARE HELP')).toBeDefined()
    expect(screen.getByText('CATALOG CLEAR HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG UNDO' })).toBeDefined()
    expect(screen.getByText('CATALOG UNDO HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG REDO' })).toBeDefined()
    expect(screen.getByText('CATALOG REDO HELP')).toBeDefined()
    expect(screen.getByRole('button', { name: 'CATALOG EXPORT PNG' })).toBeDefined()
    expect(screen.getByText('CATALOG EXPORT PNG HELP')).toBeDefined()
  })
})
