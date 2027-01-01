'use client'

import { getHistoryAvailability } from '@/lib/studio/slices/history-slice'
import { useStudioStore } from '@/lib/studio/store'
import { seedGraph } from '@/lib/studio/seed-data'
import { authoredPinIds } from '@/lib/studio/graph-layout'
import type { HierarchyDirection } from '@/lib/studio/graph-layout-modes'
import { useGraphPlacement } from '@/lib/studio/use-graph-placement'
import { useGraphLayout } from '@/lib/studio/use-graph-layout'
import {
  cullEdges,
  cullNodes,
  isLargeGraph,
  shouldRenderNodeCore,
  shouldShowNodeLabels,
  shouldShowRelationLabels,
  visibleRect,
} from '@/lib/studio/graph-culling'
import { findDirectionalNodeId, NAV_KEY_DIRECTIONS } from '@/lib/studio/graph-keyboard-nav'
import { canvasSize, canvasViewBox } from '@/lib/studio/graph-viewport'
import { useElementSize } from '@/lib/studio/use-element-size'
import { exportGraphPng } from './export-graph-png'
import { GitFork } from 'lucide-react'
import { useState, useRef, useMemo, useCallback, useLayoutEffect } from 'react'
import { GraphToolbar } from './graph-toolbar'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/lib/studio/use-reduced-motion'
import { buildAdjacencyIndex, dedupeEdgesById } from '@/lib/studio/graph-index'
import { translate as graphT } from '@/lib/i18n/messages/graph'
import { translate as navT } from '@/lib/i18n/messages/nav'
import { ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
import type { GraphLayout } from '@/lib/studio/graph-snapshot'
import { GraphComparisonDialog } from './graph-comparison-dialog'
import { MobileInspectorSheet } from '../mobile-inspector-sheet'
import { useGraphKeyboard } from './use-graph-keyboard'
import { useGraphSnapshotComparison } from './use-graph-snapshot-comparison'
import { GraphEdgeElement, GraphNodeElement } from './graph-elements'
import { useGraphCanvasGestures } from './use-graph-canvas-gestures'
import {
  GraphCanvasLegend,
  GraphCanvasStatus,
  GraphEmptyStateOverlay,
} from './graph-canvas-overlays'
import { GraphQueryPanel } from './graph-query-panel'
import {
  EMPTY_GRAPH_FILTER,
  countActiveFilterFacets,
  evaluateGraphQuery,
  filterGraph,
  pathEdgeKeys,
  restrictGraphToVerified,
  undirectedEdgeKey,
  verifiedEntityIds,
  type GraphFilter,
  type GraphPathResult,
} from '@/lib/studio/graph-query'
import {
  EMPTY_GRAPH_QUERY,
  isGraphQueryActive,
  validateGraphQuery,
  type GraphQuery,
} from '@/lib/studio/graph-query-builder'
import type { SavedGraphView } from '@/lib/studio/graph-views'

/** Interactive knowledge graph view with force, circular, and hierarchical layouts. */
export const GraphView = () => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const graphViews = useStudioStore((s) => s.graphViews)
  const saveGraphView = useStudioStore((s) => s.saveGraphView)
  const deleteGraphView = useStudioStore((s) => s.deleteGraphView)
  const selectedEntityId = useStudioStore((s) => s.selectedEntityId)
  const selectEntity = useStudioStore((s) => s.selectEntity)
  const startNew = useStudioStore((s) => s.startNew)
  const undo = useStudioStore((s) => s.undo)
  const redo = useStudioStore((s) => s.redo)
  const entityHistory = useStudioStore((s) => s.entityHistory)
  const historyIndex = useStudioStore((s) => s.historyIndex)
  const { canUndo, canRedo } = getHistoryAvailability(historyIndex, entityHistory.length)
  const [layout, setLayout] = useState<GraphLayout>('force')
  // Reading direction of the hierarchy: session view chrome, like the filter, so
  // a reload starts from the default flow rather than a hidden orientation.
  const [direction, setDirection] = useState<HierarchyDirection>('children-below')
  // A library past the large-graph threshold opens in focus mode so the first
  // paint is a neighborhood, not thousands of nodes (#1053).
  const [focusMode, setFocusMode] = useState(() => isLargeGraph(entities.length))
  const [showMore, setShowMore] = useState(false)
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  // Structural queries are canvas chrome, not corpus data: they stay in view
  // state so a reload starts from the full graph rather than a hidden filter.
  const [filter, setFilter] = useState<GraphFilter>(EMPTY_GRAPH_FILTER)
  const [query, setQuery] = useState<GraphQuery>(EMPTY_GRAPH_QUERY)
  const [pathResult, setPathResult] = useState<GraphPathResult | null>(null)
  // Verified-only is session view chrome like the flat filter: it narrows the
  // canvas on top of whatever facet or query is active and is deliberately
  // NOT persisted — not in saved views, not in storage — so a reload always
  // starts from the full graph rather than a hidden restriction.
  const [verifiedOnly, setVerifiedOnly] = useState(false)
  const queryIssues = useMemo(() => validateGraphQuery(query), [query])
  const hasActiveQuery = useMemo(
    () => isGraphQueryActive(query) && queryIssues.length === 0,
    [query, queryIssues],
  )
  // Filtering happens before placement so hidden nodes cannot stretch the
  // canvas band or leave dangling edges behind. A valid composed query takes
  // precedence over the flat filter and runs through the same evaluator the
  // builder preview uses.
  const filtered = useMemo(() => {
    const base = hasActiveQuery
      ? evaluateGraphQuery(entities, claims, query)
      : filterGraph(entities, claims, filter)
    if (!verifiedOnly) return base
    return restrictGraphToVerified(base, verifiedEntityIds(claims))
  }, [entities, claims, filter, query, hasActiveQuery, verifiedOnly])
  const [queriesOpen, setQueriesOpen] = useState(false)

  // The placement band reshapes itself to the rendered canvas (plans/152 §6.1).
  // The measured box is the canvas container's own, never a node position the
  // layout produces, so reshaping the band cannot change what it is measured
  // from — the measurement is loop-free by construction.
  const canvasRef = useRef<HTMLDivElement>(null)
  const viewport = useElementSize(canvasRef)
  // Build adjacency index for O(1) focus-mode neighbor lookups
  const adjacency = useMemo(() => buildAdjacencyIndex(entities), [entities])
  // Large corpora place across animation frames; small ones resolve in one pass.
  const placedNodes = useGraphPlacement(filtered.entities, seedGraph.nodes, viewport)

  const { nodes, edges } = useMemo(() => {
    const nodesList = placedNodes
    const nodeIds = new Set(nodesList.map((n) => n.id))
    const edgesList = dedupeEdgesById(
      filtered.edges.filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target)),
    )
    return { nodes: nodesList, edges: edgesList }
  }, [filtered, placedNodes])

  // Solve the active layout against the graph's real topology. Large force
  // relaxations advance across frames and report their own state; the snapshot
  // restore clamp calls the same adapter with the same authored pins.
  const pinnedIds = useMemo(() => authoredPinIds(layout), [layout])
  const layoutState = useGraphLayout(nodes, layout, edges, direction, pinnedIds)
  const positioned = layoutState.nodes

  // The canvas grows with the placed nodes so nothing is drawn off-canvas. It is
  // derived from `positioned` rather than `visibleNodes`: focus mode filters what
  // is drawn, and the canvas must not shrink under the nodes when it toggles.
  const canvas = useMemo(() => canvasSize(positioned), [positioned])

  // Snapshot state and canvas shortcuts; the shortcuts clamp panning with the
  // same dynamic bound the drag path uses, so they need the live canvas (the
  // snapshot restore derives its bound from the saved layout instead).
  const {
    hasSnapshot,
    comparisonDiff,
    isCompareOpen,
    saveSnapshot,
    restoreSnapshot,
    clearSnapshot,
    compareSnapshot,
    closeCompare,
  } = useGraphSnapshotComparison({
    layout,
    focusMode,
    selectedEntityId,
    panOffset,
    zoom,
    entities,
    viewport,
    setLayout,
    setFocusMode,
    setPanOffset,
    setZoom,
    selectEntity,
  })
  const handleGraphKeyDown = useGraphKeyboard({
    isCompareOpen,
    selectedEntityId,
    entities,
    canvas,
    zoom,
    setPanOffset,
    setZoom,
  })

  const visibleNodes = useMemo(() => {
    if (focusMode && selectedEntityId) {
      const neighbors = adjacency.get(selectedEntityId)
      return positioned.filter(
        (n) => n.id === selectedEntityId || (neighbors?.has(n.id) ?? false),
      )
    }
    return positioned
  }, [focusMode, selectedEntityId, adjacency, positioned])

  const visibleEdges = useMemo(() => {
    const ids = new Set(visibleNodes.map((n) => n.id))
    return edges.filter((e) => ids.has(e.source) && ids.has(e.target))
  }, [visibleNodes, edges])

  // Rendering culling: the canvas is much larger than the viewport once zoomed
  // in or panned, so only the nodes the viewBox can show are mounted. The rect
  // includes the letterboxing `preserveAspectRatio="xMidYMid meet"` adds on the
  // wider axis, so a node visible at the edge is never culled. The counts above
  // still describe the graph in scope.
  const viewRect = useMemo(
    () => visibleRect(canvas, zoom, panOffset, viewport),
    [canvas, zoom, panOffset, viewport],
  )
  const renderedNodes = useMemo(
    () => cullNodes(visibleNodes, viewRect),
    [visibleNodes, viewRect],
  )
  const renderedNodesRef = useRef(renderedNodes)
  useLayoutEffect(() => {
    renderedNodesRef.current = renderedNodes
  }, [renderedNodes])
  const renderedNodeIds = useMemo(
    () => new Set(renderedNodes.map((node) => node.id)),
    [renderedNodes],
  )
  const renderedEdges = useMemo(
    () => cullEdges(visibleEdges, renderedNodeIds),
    [visibleEdges, renderedNodeIds],
  )
  // Roving tabindex: with 5,000 nodes every one of them being a tab stop made
  // the graph impossible to Tab past, so exactly one node is tabbable and the
  // arrow keys move between them (plans/213).
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null)
  const tabbableNodeId = useMemo(() => {
    if (activeNodeId && renderedNodeIds.has(activeNodeId)) return activeNodeId
    return renderedNodes[0]?.id ?? null
  }, [activeNodeId, renderedNodeIds, renderedNodes])
  const hiddenNodeCount = visibleNodes.length - renderedNodes.length
  const showNodeLabels = shouldShowNodeLabels(visibleNodes.length, zoom)
  const showRelationLabels = shouldShowRelationLabels(visibleNodes.length, zoom)
  const showNodeCore = shouldRenderNodeCore(visibleNodes.length)
  const placementPending = placedNodes.length < filtered.entities.length

  const visibleNodeMap = useMemo(
    () => new Map(visibleNodes.map((n) => [n.id, n])),
    [visibleNodes],
  )

  // Path highlight: canonical undirected keys, because a traversal may walk a
  // stored link in either direction.
  const pathEdgeKeySet = useMemo(
    () => (pathResult?.found ? pathEdgeKeys(pathResult.edges) : new Set<string>()),
    [pathResult],
  )
  const pathNodeIdSet = useMemo(
    () => new Set(pathResult?.found ? pathResult.nodeIds : []),
    [pathResult],
  )
  const activeFilterCount = hasActiveQuery ? 1 : countActiveFilterFacets(filter)
  const currentViewInput = useMemo(
    () => ({
      name: '',
      filter,
      query,
      layout,
      focusMode,
      viewport: { panX: panOffset.x, panY: panOffset.y, zoom },
    }),
    [filter, query, layout, focusMode, panOffset, zoom],
  )

  const handleApplyView = useCallback(
    (view: SavedGraphView) => {
      setFilter(view.filter)
      setLayout(view.layout)
      setQuery(view.query ?? EMPTY_GRAPH_QUERY)
      setPanOffset({ x: view.viewport.panX, y: view.viewport.panY })
      setZoom(view.viewport.zoom)
      setPathResult(null)
    },
    [],
  )

  const reducedMotion = useReducedMotion()
  const { svgRef, isDraggingRef, handlePointerDown, handlePointerMove, handlePointerUp, handleWheel } =
    useGraphCanvasGestures({ canvas, zoom, setZoom, panOffset, setPanOffset })
  const handleExportPng = useCallback(() => {
    exportGraphPng(svgRef.current)
  }, [svgRef])

  // Gate the rotation animation on the selected node indicator
  const animDur = reducedMotion ? '0s' : '8s'
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null)

  /** Moves DOM focus to a rendered node without needing a CSS selector escape. */
  const focusNode = useCallback(
    (nodeId: string) => {
      const group = Array.from(
        svgRef.current?.querySelectorAll<SVGGElement>('[data-node-id]') ?? [],
      ).find((element) => element.dataset.nodeId === nodeId)
      group?.focus()
    },
    [svgRef],
  )

  const handleNodeKeyDown = useCallback(
    (nodeId: string, e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        // The canvas pans on arrows and resets on other keys; a key handled
        // here must not also reach it.
        e.stopPropagation()
        selectEntity(nodeId)
        return
      }
      const direction = NAV_KEY_DIRECTIONS[e.key]
      if (!direction) return
      e.preventDefault()
      e.stopPropagation()
      const nextNodeId = findDirectionalNodeId(renderedNodesRef.current, nodeId, direction)
      if (!nextNodeId) return
      setActiveNodeId(nextNodeId)
      focusNode(nextNodeId)
    },
    [selectEntity, focusNode],
  )
  const handleNodeFocus = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId)
    setActiveNodeId(nodeId)
  }, [])
  const handleNodeBlur = useCallback(() => {
    setFocusedNodeId(null)
  }, [])
  const handleNodeClick = useCallback(
    (nodeId: string, isCurrentlySelected: boolean) => {
      if (isDraggingRef.current) return
      selectEntity(isCurrentlySelected ? null : nodeId)
    },
    [isDraggingRef, selectEntity],
  )

  return (
    <div className={cn('flex h-full flex-col', VIEW_CONTAINER_CLASS)}>
      <ViewHeader icon={GitFork} title={navT('nav.graph.title')} subtitle={graphT('graph.subtitle')} />
      {/* Toolbar — extracted to GraphToolbar */}
      <GraphToolbar
        layout={layout}
        onLayoutChange={setLayout}
        direction={direction}
        onToggleDirection={() => {
          setDirection(direction === 'children-below' ? 'children-above' : 'children-below')
        }}
        focusMode={focusMode}
        onToggleFocusMode={() => { setFocusMode(!focusMode) }}
        verifiedOnly={verifiedOnly}
        onToggleVerifiedOnly={() => { setVerifiedOnly(!verifiedOnly) }}
        onSaveSnapshot={saveSnapshot}
        onRestoreSnapshot={restoreSnapshot}
        onClearSnapshot={clearSnapshot}
        onCompareSnapshot={compareSnapshot}
        hasSnapshot={hasSnapshot}
        showMore={showMore}
        onToggleShowMore={() => { setShowMore(!showMore) }}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onExportPng={handleExportPng}
        nodeCount={visibleNodes.length}
        edgeCount={visibleEdges.length}
        queriesOpen={queriesOpen}
        onToggleQueries={() => { setQueriesOpen(!queriesOpen) }}
        activeFilterCount={activeFilterCount}
      />
      {queriesOpen && (
        <GraphQueryPanel
          entities={entities}
          claims={claims}
          filter={filter}
          onFilterChange={setFilter}
          pathResult={pathResult}
          query={query}
          onQueryChange={setQuery}
          onPathResult={setPathResult}
          views={graphViews}
          onSaveView={saveGraphView}
          onApplyView={handleApplyView}
          onDeleteView={deleteGraphView}
          currentView={currentViewInput}
        />
      )}

      <GraphCanvasStatus
        placementPending={placementPending}
        placedCount={placedNodes.length}
        entityCount={filtered.entities.length}
        layoutStatus={layoutState.status}
        iterationsDone={layoutState.iterationsDone}
        iterationsTotal={layoutState.iterationsTotal}
        layoutFallback={layoutState.mode === 'fallback'}
        layoutWarnings={layoutState.warnings}
        hiddenNodeCount={hiddenNodeCount}
        renderedCount={renderedNodes.length}
        visibleCount={visibleNodes.length}
      />

      {/* Canvas */}
      <div
        className="relative min-h-48 flex-1 canvas-grid overflow-hidden"
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label={graphT('graph.canvas.ariaLabel')}
        onKeyDown={handleGraphKeyDown}
      >
        <svg
          ref={svgRef}
          viewBox={canvasViewBox(canvas, zoom, panOffset)}
          className="h-full w-full touch-none select-none cursor-grab active:cursor-grabbing"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={graphT('graph.canvas.imageLabel', String(visibleNodes.length), String(visibleEdges.length))}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onWheel={handleWheel}
        >
          {/* Edges */}
          <g>
            {renderedEdges.map((edge) => {
              const sourceNode = visibleNodeMap.get(edge.source)
              const targetNode = visibleNodeMap.get(edge.target)
              if (!sourceNode || !targetNode) return null
              return (
                <GraphEdgeElement
                  key={edge.id}
                  edge={edge}
                  sourceNode={sourceNode}
                  targetNode={targetNode}
                  selectedEntityId={selectedEntityId}
                  pathHighlighted={pathEdgeKeySet.has(undirectedEdgeKey(edge.source, edge.target))}
                  showRelationLabel={showRelationLabels}
                />
              )
            })}
          </g>

          {/* Nodes */}
          <g>
            {renderedNodes.map((n) => (
              <GraphNodeElement
                key={n.id}
                node={n}
                selected={n.id === selectedEntityId}
                focused={focusedNodeId === n.id}
                onPath={pathNodeIdSet.has(n.id)}
                showLabel={showNodeLabels}
                showCore={showNodeCore}
                animDur={animDur}
                tabIndex={n.id === tabbableNodeId ? 0 : -1}
                onSelect={handleNodeClick}
                onKeyDown={handleNodeKeyDown}
                onFocusNode={handleNodeFocus}
                onBlurNode={handleNodeBlur}
              />
            ))}
          </g>
        </svg>

        {/* Empty overlay — the canvas is a dead end without a create action. */}
        <GraphEmptyStateOverlay entityCount={nodes.length} onCreateEntity={() => { startNew() }} />

        <GraphCanvasLegend />
      </div>

      <GraphComparisonDialog
        open={isCompareOpen}
        onClose={closeCompare}
        diff={comparisonDiff}
      />

      {/* Mobile inspector: floating "Inspect" button + bottom sheet, visible
          only below `wide` where the desktop sidebar inspector is hidden. */}
      <MobileInspectorSheet />
    </div>
  )
}
