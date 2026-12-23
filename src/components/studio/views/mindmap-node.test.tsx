import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render } from '@testing-library/react'

const metaMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/studio/entity-types', () => ({
  getEntityTypeMeta: metaMock,
}))

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, initial: _initial, animate: _animate, transition: _transition, exit: _exit, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
      <div {...(props as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => children,
}))

vi.mock('lucide-react', () => ({
  ChevronDown: () => <span />,
  ChevronRight: () => <span />,
}))

import { MindMapNode, type MindMapNodeProps, type TreeNode } from './mindmap-node'
import { ROOMY_DENSITY } from './mindmap-density'

const node: TreeNode = {
  entity: { id: 'root', name: 'Root', type: 'note' },
  children: [],
}

const props: MindMapNodeProps = {
  node,
  level: 0,
  position: 1,
  siblingCount: 1,
  density: ROOMY_DENSITY,
  reducedMotion: true,
  expandedIds: new Set<string>(),
  selectedEntityId: null,
  tabStopId: 'root',
  onFocusNode: vi.fn(),
  onOpenNode: vi.fn(),
  onToggleNode: vi.fn(),
  onRowKeyDown: vi.fn(),
}

describe('MindMapNode render profiling', () => {
  beforeEach(() => {
    metaMock.mockReset()
    metaMock.mockReturnValue({ dot: 'dot', label: 'Note' })
  })

  it('prunes unrelated state churn but renders a newly selected row once (plan 264 #23)', () => {
    const { rerender } = render(<MindMapNode {...props} />)
    expect(metaMock).toHaveBeenCalledTimes(1)

    rerender(<MindMapNode {...props} selectedEntityId="another-entity" />)
    expect(metaMock).toHaveBeenCalledTimes(1)

    rerender(<MindMapNode {...props} selectedEntityId="root" />)
    expect(metaMock).toHaveBeenCalledTimes(2)
  })
})
