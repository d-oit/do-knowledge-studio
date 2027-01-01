import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@/lib/i18n/messages/graph', () => ({
  translate: (key: string, ...args: string[]) => `CATALOG ${key} ${args.join('/')}`.trim(),
}))

import { GraphCanvasStatus } from './graph-canvas-overlays'
import type { LayoutWarning } from '@/lib/studio/graph-layout-modes'

/** Idle inputs: nothing pending, nothing hidden, nothing to report. */
const idle = {
  placementPending: false,
  placedCount: 0,
  entityCount: 0,
  layoutStatus: 'completed' as const,
  iterationsDone: 0,
  iterationsTotal: 0,
  layoutFallback: false,
  layoutWarnings: [] as readonly LayoutWarning[],
  hiddenNodeCount: 0,
  renderedCount: 0,
  visibleCount: 0,
}

describe('GraphCanvasStatus', () => {
  it('says nothing when the canvas is complete and fully visible', () => {
    const { container } = render(<GraphCanvasStatus {...idle} />)

    expect(container.firstChild).toBeNull()
  })

  it('announces a relaxation that is still running, with its progress', () => {
    render(
      <GraphCanvasStatus {...idle} layoutStatus="running" iterationsDone={24} iterationsTotal={120} />,
    )

    expect(screen.getByRole('status').textContent).toContain('graph.scale.relaxing 24/120')
  })

  it('announces the named grid fallback instead of presenting it as structure', () => {
    render(<GraphCanvasStatus {...idle} layoutStatus="fallback" layoutFallback />)

    expect(screen.getByRole('status').textContent).toContain('graph.scale.fallback')
  })

  it('announces structural warnings the layout had to work around', () => {
    const warnings: LayoutWarning[] = [
      { code: 'cycle', nodeIds: ['a', 'b'] },
      { code: 'multi-parent', nodeIds: ['c'] },
    ]
    render(<GraphCanvasStatus {...idle} layoutWarnings={warnings} />)

    expect(screen.getByRole('status').textContent).toContain('graph.scale.warnings 2')
  })

  it('stays quiet about a merely disconnected corpus', () => {
    const { container } = render(
      <GraphCanvasStatus
        {...idle}
        layoutWarnings={[{ code: 'disconnected', nodeIds: ['c', 'e'] }]}
      />,
    )

    expect(container.firstChild).toBeNull()
  })

  it('keeps reporting culled nodes when nothing else is pending', () => {
    render(<GraphCanvasStatus {...idle} hiddenNodeCount={4} renderedCount={6} visibleCount={10} />)

    expect(screen.getByRole('status').textContent).toContain('graph.scale.partial 6/10')
  })

  it('lets placement outrank the layout notices while the corpus fills', () => {
    render(
      <GraphCanvasStatus
        {...idle}
        placementPending
        placedCount={5}
        entityCount={40}
        layoutStatus="running"
        iterationsDone={1}
        iterationsTotal={120}
      />,
    )

    expect(screen.getByRole('status').textContent).toContain('graph.scale.placing 5/40')
  })
})
