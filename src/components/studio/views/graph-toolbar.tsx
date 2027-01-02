'use client'

import { useId } from 'react'
import {
  Circle,
  GitFork,
  Layers,
  Focus,
  Camera,
  GitCompare,
  History,
  Trash2,
  RotateCcw,
  RotateCw,
  Download,
  MoreHorizontal,
  Sliders,
  CheckCircle2,
  ArrowDownUp,
} from 'lucide-react'
import { ToolbarBtn, ToggleButtonGroup, Divider } from '../ui/shared-primitives'
import { cn } from '@/lib/utils'

import type { GraphLayout } from '@/lib/studio/graph-snapshot'
import type { HierarchyDirection } from '@/lib/studio/graph-layout-modes'
import { translate as graphT } from '@/lib/i18n/messages/graph'

/** Re-exported for callers that only need the layout union. */
export type LayoutType = GraphLayout

const translateLayout = (layout: LayoutType): string => {
  if (layout === 'force') return graphT('graph.toolbar.layout.force')
  if (layout === 'circular') return graphT('graph.toolbar.layout.circular')
  return graphT('graph.toolbar.layout.hierarchical')
}

interface GraphToolbarProps {
  layout: LayoutType
  onLayoutChange: (layout: LayoutType) => void
  /** Reading direction of the hierarchy (Issue #1450). */
  direction: HierarchyDirection
  onToggleDirection: () => void
  focusMode: boolean
  onToggleFocusMode: () => void
  /** Whether the canvas is narrowed to entities with a verified claim. */
  verifiedOnly: boolean
  onToggleVerifiedOnly: () => void
  onSaveSnapshot: () => void
  onRestoreSnapshot: () => void
  onClearSnapshot: () => void
  onCompareSnapshot: () => void
  /** Whether a restorable snapshot is currently stored. */
  hasSnapshot: boolean
  showMore: boolean
  onToggleShowMore: () => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onExportPng: () => void
  nodeCount: number
  edgeCount: number
  /** Whether the query/filter/saved-view panel is open. */
  queriesOpen: boolean
  onToggleQueries: () => void
  /** Number of filter facets currently narrowing the canvas. */
  activeFilterCount: number
}

/** Toolbar for the knowledge graph view with layout switching, focus mode, and history actions. */
export const GraphToolbar = ({
  layout,
  onLayoutChange,
  direction,
  onToggleDirection,
  focusMode,
  onToggleFocusMode,
  verifiedOnly,
  onToggleVerifiedOnly,
  onSaveSnapshot,
  onRestoreSnapshot,
  onClearSnapshot,
  onCompareSnapshot,
  hasSnapshot,
  showMore,
  onToggleShowMore,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onExportPng,
  nodeCount,
  edgeCount,
  queriesOpen,
  onToggleQueries,
  activeFilterCount,
}: GraphToolbarProps) => {
  const moreControlsId = useId()

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-b border-border bg-card/50 px-5 py-2.5"
      role="toolbar"
      aria-label={graphT('graph.toolbar.ariaLabel')}
    >
      <ToggleButtonGroup label={graphT('graph.toolbar.layout')}>
        {(['force', 'circular', 'hierarchical'] as LayoutType[]).map((l) => (
          <button
            key={l}
            onClick={() => {
              onLayoutChange(l)
            }}
            aria-pressed={layout === l}
            className={cn(
              'flex min-h-touch min-w-touch items-center gap-1 rounded px-2 py-1 text-label font-medium capitalize transition-colors focus-ring',
              layout === l
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-ink-mute hover:text-ink',
            )}
          >
            {l === 'force' && <GitFork className="h-3 w-3" />}
            {l === 'circular' && <Circle className="h-3 w-3" />}
            {l === 'hierarchical' && <Layers className="h-3 w-3" />}
            {translateLayout(l)}
          </button>
        ))}
      </ToggleButtonGroup>

      {layout === 'hierarchical' && (
        <ToolbarBtn
          icon={ArrowDownUp}
          label={graphT(
            direction === 'children-below'
              ? 'graph.toolbar.direction.below'
              : 'graph.toolbar.direction.above',
          )}
          help={graphT('graph.toolbar.directionHelp')}
          ariaExpanded={undefined}
          active={direction === 'children-above'}
          onClick={onToggleDirection}
        />
      )}

      <Divider />

      <ToolbarBtn
        icon={Sliders}
        label={graphT('graph.queries.toggle')}
        help={graphT('graph.queries.toggleHelp')}
        active={queriesOpen || activeFilterCount > 0}
        ariaExpanded={queriesOpen}
        onClick={onToggleQueries}
      />
      <ToolbarBtn
        icon={Focus}
        label={graphT('graph.toolbar.focus')}
        help={graphT('graph.toolbar.focusHelp')}
        active={focusMode}
        onClick={onToggleFocusMode}
      />
      <ToolbarBtn
        icon={CheckCircle2}
        label={graphT('graph.verified.toggle')}
        help={graphT('graph.verified.toggleHelp')}
        active={verifiedOnly}
        onClick={onToggleVerifiedOnly}
      />
      <ToolbarBtn
        icon={Camera}
        label={graphT('graph.toolbar.saveSnapshot')}
        help={graphT('graph.toolbar.saveSnapshotHelp')}
        onClick={onSaveSnapshot}
      />
      <ToolbarBtn
        icon={History}
        label={graphT('graph.toolbar.restoreSnapshot')}
        help={hasSnapshot ? graphT('graph.toolbar.restoreSnapshotHelp') : graphT('graph.toolbar.noSnapshotHelp')}
        disabled={!hasSnapshot}
        onClick={onRestoreSnapshot}
      />
      <ToolbarBtn
        icon={GitCompare}
        label={graphT('graph.toolbar.compareRevision')}
        help={hasSnapshot ? graphT('graph.toolbar.compareRevisionHelp') : graphT('graph.toolbar.noSnapshotHelp')}
        disabled={!hasSnapshot}
        onClick={onCompareSnapshot}
      />
      <ToolbarBtn
        icon={Trash2}
        label={graphT('graph.toolbar.clearSnapshot')}
        help={hasSnapshot ? graphT('graph.toolbar.clearSnapshotHelp') : graphT('graph.toolbar.noSnapshotHelp')}
        disabled={!hasSnapshot}
        onClick={onClearSnapshot}
      />

      <ToolbarBtn
        icon={MoreHorizontal}
        label={graphT('graph.toolbar.more')}
        active={showMore}
        ariaExpanded={showMore}
        ariaControls={showMore ? moreControlsId : undefined}
        onClick={onToggleShowMore}
      />
      {showMore && (
        <div
          id={moreControlsId}
          className="flex items-center gap-1.5 rounded-md border border-border bg-background p-1"
        >
          <ToolbarBtn
            icon={RotateCcw}
            label={graphT('graph.toolbar.undo')}
            help={graphT('graph.toolbar.undoHelp')}
            disabled={!canUndo}
            onClick={onUndo}
          />
          <ToolbarBtn
            icon={RotateCw}
            label={graphT('graph.toolbar.redo')}
            help={graphT('graph.toolbar.redoHelp')}
            disabled={!canRedo}
            onClick={onRedo}
          />
          <ToolbarBtn
            icon={Download}
            label={graphT('graph.toolbar.exportPng')}
            help={graphT('graph.toolbar.exportPngHelp')}
            onClick={onExportPng}
          />
        </div>
      )}

      <div className="flex-1" />

      <span className="hidden text-label text-ink-faint sm:inline">
        {graphT('graph.toolbar.counts', String(nodeCount), String(edgeCount))}
      </span>
    </div>
  )
}
