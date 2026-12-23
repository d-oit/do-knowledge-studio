import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => <span className={className} />
  return {
    Circle: Icon,
    GitFork: Icon,
    Layers: Icon,
    Focus: Icon,
    Camera: Icon,
    GitCompare: Icon,
    History: Icon,
    Trash2: Icon,
    RotateCcw: Icon,
    RotateCw: Icon,
    Download: Icon,
    MoreHorizontal: Icon,
    Sliders: Icon,
    CheckCircle2: Icon,
  }
})

vi.mock('@/lib/i18n/messages/graph', () => ({
  translate: (key: string, ...args: string[]) =>
    key === 'graph.toolbar.counts' ? `CATALOG counts ${args.join('/')}` : `CATALOG ${key}`,
}))

type MockToolbarButtonProps = {
  icon: unknown
  label: string
  help?: string
  active?: boolean
  ariaExpanded?: boolean
  ariaControls?: string
  onClick?: () => void
  disabled?: boolean
}

vi.mock('../ui/shared-primitives', () => ({
  ToolbarBtn: ({ icon: _icon, label, help, active, ariaExpanded, ariaControls, onClick, disabled }: MockToolbarButtonProps) => (
    <button
      aria-label={label}
      data-help={help}
      aria-pressed={ariaExpanded === undefined ? active : undefined}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      onClick={onClick}
      disabled={disabled}
    >
      {label}
    </button>
  ),
  ToggleButtonGroup: ({ label, children }: { label: string; children: ReactNode }) => (
    <div role="group" aria-label={label}>{children}</div>
  ),
  Divider: () => <hr />,
}))

import { GraphToolbar } from './graph-toolbar'

const props = {
  layout: 'force' as const,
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
  showMore: true,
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
}

describe('GraphToolbar message catalog', () => {
  it('uses catalog labels, help, layout names, and counts (plan 264 #21)', () => {
    const { rerender } = render(<GraphToolbar {...props} />)

    expect(screen.getByRole('toolbar', { name: 'CATALOG graph.toolbar.ariaLabel' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'CATALOG graph.toolbar.layout' })).toBeDefined()
    expect(screen.getByText('CATALOG graph.toolbar.layout.force')).toBeDefined()
    expect(screen.getByText('CATALOG graph.toolbar.layout.circular')).toBeDefined()
    expect(screen.getByText('CATALOG graph.toolbar.layout.hierarchical')).toBeDefined()
    expect(screen.getByLabelText('CATALOG graph.toolbar.focus')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.focusHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.saveSnapshot')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.saveSnapshotHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.restoreSnapshot')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.noSnapshotHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.compareRevision')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.noSnapshotHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.clearSnapshot')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.noSnapshotHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.more')).toBeDefined()
    expect(screen.getByLabelText('CATALOG graph.toolbar.undo')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.undoHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.redo')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.redoHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.exportPng')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.exportPngHelp')
    expect(screen.getByText('CATALOG counts 3/1')).toBeDefined()

    rerender(<GraphToolbar {...props} hasSnapshot />)
    expect(screen.getByLabelText('CATALOG graph.toolbar.restoreSnapshot')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.restoreSnapshotHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.compareRevision')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.compareRevisionHelp')
    expect(screen.getByLabelText('CATALOG graph.toolbar.clearSnapshot')).toHaveAttribute('data-help', 'CATALOG graph.toolbar.clearSnapshotHelp')
  })
})
