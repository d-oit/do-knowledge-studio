import { getEntityTypeDefs } from '@/lib/studio/entity-types'
import { translate as entityTypesT } from '@/lib/i18n/messages/entity-types'
import { translate as graphT } from '@/lib/i18n/messages/graph'
import { CircleDot, Plus } from 'lucide-react'
import { ViewEmptyState } from '../ui/shared-primitives'
import { cn } from '@/lib/utils'
import type { LayoutSolverStatus } from '@/lib/studio/graph-layout-solver'
import type { LayoutWarning } from '@/lib/studio/graph-layout-modes'

interface GraphCanvasLegendProps {
  /** Class of the positioning wrapper; the overlay owns pointer-events. */
  className?: string
}

/**
 * Floating legend of registered entity types. Display-only: the wrapper must
 * stay pointer-events-none so it never blocks clicks on nodes beneath it
 * (intermittent `Mentions Note` click loss).
 */
export const GraphCanvasLegend = ({ className }: GraphCanvasLegendProps) => (
  <div
    className={cn(
      'pointer-events-none absolute bottom-4 left-4 rounded-lg border border-border bg-background/90 p-3 backdrop-blur-sm',
      className,
    )}
  >
    <div className="mb-2 text-caption font-semibold uppercase tracking-wide text-ink-faint">
      {entityTypesT('entity-types.legendHeading')}
    </div>
    <div className="space-y-1">
      {getEntityTypeDefs().map((def) => (
        <div key={def.id} className="flex items-center gap-2 text-label text-ink-soft">
          {/* A registered type may carry a blank `dot` class; fall back to the
              neutral token so the legend marker stays visible. */}
          <span className={cn('h-2 w-2 rounded-full', def.dot.trim() ? def.dot : 'bg-ink-faint')} />
          {def.label}
        </div>
      ))}
    </div>
  </div>
)

interface GraphEmptyStateOverlayProps {
  entityCount: number
  onCreateEntity: () => void
}

/** Centered create action: the canvas is a dead end without one. */
export const GraphEmptyStateOverlay = ({ entityCount, onCreateEntity }: GraphEmptyStateOverlayProps) =>
  entityCount === 0 ? (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <ViewEmptyState
        icon={CircleDot}
        title={graphT('graph.empty.title')}
        body={graphT('graph.empty.body')}
        actionLabel={graphT('graph.empty.action')}
        actionIcon={Plus}
        onAction={onCreateEntity}
        className="pointer-events-auto max-w-md bg-card/95"
      />
    </div>
  ) : null

interface GraphCanvasStatusProps {
  /** Whether progressive placement has not finished filling the corpus yet. */
  placementPending: boolean
  placedCount: number
  entityCount: number
  /** Nodes the solver has positioned so far, and the solve's own state. */
  layoutStatus: LayoutSolverStatus
  iterationsDone: number
  iterationsTotal: number
  /** Whether the layout fell back to the named grid. */
  layoutFallback: boolean
  /** Structural facts the layout could not express. */
  layoutWarnings: readonly LayoutWarning[]
  /** Nodes outside the viewBox, and the nodes in scope. */
  hiddenNodeCount: number
  renderedCount: number
  visibleCount: number
}

/**
 * The canvas's `role="status"` line: one honest sentence about what the view is
 * currently showing, in priority order — still placing, still relaxing, fell
 * back to the grid, worked around structure, or culled nodes out of view.
 *
 * Every message is text, not colour or geometry, so a screen-reader user learns
 * the same thing a sighted user does (Issue #1450).
 */
export const GraphCanvasStatus = ({
  placementPending,
  placedCount,
  entityCount,
  layoutStatus,
  iterationsDone,
  iterationsTotal,
  layoutFallback,
  layoutWarnings,
  hiddenNodeCount,
  renderedCount,
  visibleCount,
}: GraphCanvasStatusProps) => {
  // A disconnected corpus is normal for a knowledge graph and needs no notice;
  // cycles, multiple parents and unknown links are what degraded the picture.
  const degradedWarnings = layoutWarnings.filter((warning) => warning.code !== 'disconnected')
  let message: string | null = null
  if (placementPending) {
    message = graphT('graph.scale.placing', String(placedCount), String(entityCount))
  } else if (layoutStatus === 'running') {
    message = graphT('graph.scale.relaxing', String(iterationsDone), String(iterationsTotal))
  } else if (layoutFallback) {
    message = graphT('graph.scale.fallback')
  } else if (degradedWarnings.length > 0) {
    message = graphT('graph.scale.warnings', String(degradedWarnings.length))
  } else if (hiddenNodeCount > 0) {
    message = graphT('graph.scale.partial', String(renderedCount), String(visibleCount))
  }

  if (message === null) return null
  return (
    <p
      role="status"
      className="border-b border-border bg-saffron-soft px-5 py-1.5 text-label text-saffron-deep"
    >
      {message}
    </p>
  )
}
