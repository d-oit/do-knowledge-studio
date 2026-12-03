import { getEntityTypeDefs } from '@/lib/studio/entity-types'
import { translate as entityTypesT } from '@/lib/i18n/messages/entity-types'
import { translate as graphT } from '@/lib/i18n/messages/graph'
import { CircleDot, Plus } from 'lucide-react'
import { ViewEmptyState } from '../ui/shared-primitives'
import { cn } from '@/lib/utils'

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
