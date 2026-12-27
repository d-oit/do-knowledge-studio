'use client'

import { getHistoryAvailability } from '@/lib/studio/slices/history-slice'
import { useStudioStore } from '@/lib/studio/store'
import {
  BrainCircuit,
  Plus,
  Sliders,
} from 'lucide-react'
import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { cn } from '@/lib/utils'
import { Divider, ViewEmptyState, ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
import { todayStamp } from './export-types'
import { exportElementAsPng } from './mindmap-export'
import { useReducedMotion } from '@/lib/studio/use-reduced-motion'
import { buildEntityIndex } from '@/lib/studio/graph-index'
import { getMindMapDensity } from './mindmap-density'
import { MindMapToolbarActions } from './mindmap-toolbar-actions'
import { translate as t } from '@/lib/i18n/messages/mindmap'
import { translate as navT } from '@/lib/i18n/messages/nav'
import { translate as announceT } from '@/lib/i18n/messages/announce'
import { useAnnouncer } from '@/lib/a11y/announcer'
import { logger } from '@/lib/logging/logger'
import { MindMapNode, type TreeNode } from './mindmap-node'
import { MobileInspectorSheet } from '../mobile-inspector-sheet'

/** Subsystem tag for mind-map PNG export logs. */
const log = logger.child({ area: 'export' })

/** Interactive mind map view with expandable tree, keyboard navigation, and PNG export. */
export const MindMapView = () => {
  const entities = useStudioStore((s) => s.entities)
  const selectEntity = useStudioStore((s) => s.selectEntity)
  // Store selection, distinct from the roving-tabindex focus (APG treeview).
  const selectedEntityId = useStudioStore((s) => s.selectedEntityId)
  const setView = useStudioStore((s) => s.setView)
  const startNew = useStudioStore((s) => s.startNew)
  const [rootId, setRootId] = useState(entities[0]?.id || '')
  const [depth, setDepth] = useState(3)
  const [compact, setCompact] = useState(false)
  const reducedMotion = useReducedMotion()
  const entityIndex = useMemo(() => buildEntityIndex(entities), [entities])
  const density = useMemo(() => getMindMapDensity(compact), [compact])
  const announce = useAnnouncer()
  const densityLabel = compact
    ? t('mindmap.density.compact')
    : t('mindmap.density.comfortable')
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const treeItemsRef = useRef<NodeListOf<HTMLElement> | null>(null)
  const [syncKey, setSyncKey] = useState(0)
  const commitEntities = useStudioStore((s) => s.commitEntities)
  const deleteEntity = useStudioStore((s) => s.deleteEntity)
  const startEdit = useStudioStore((s) => s.startEdit)
  const undo = useStudioStore((s) => s.undo)
  const redo = useStudioStore((s) => s.redo)
  const entityHistory = useStudioStore((s) => s.entityHistory)
  const historyIndex = useStudioStore((s) => s.historyIndex)
  const { canUndo, canRedo } = getHistoryAvailability(historyIndex, entityHistory.length)

  const addChildToNode = useCallback((parentId: string) => {
    const nodeEntity = entityIndex.get(parentId)
    if (!nodeEntity) return
    const childId = crypto.randomUUID()
    const childEntity = {
      id: childId,
      name: t('mindmap.node.newChild'),
      type: 'note' as const,
      description: '',
      content: '',
      tags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      links: [],
    }
    const parentWithLink = {
      ...nodeEntity,
      links: [...nodeEntity.links, { targetId: childId, relation: 'contains' }],
      updatedAt: new Date().toISOString(),
    }
    commitEntities([childEntity, parentWithLink])
    setFocusedNodeId(childId)
  }, [entityIndex, commitEntities])

  /** Deletes the focused node and names it for screen readers. */
  const deleteFocusedNode = useCallback(() => {
    if (!focusedNodeId) return
    const nodeEntity = entityIndex.get(focusedNodeId)
    if (!nodeEntity) return
    announce(announceT('announce.entityDeleted', nodeEntity.name))
    deleteEntity(focusedNodeId)
    setFocusedNodeId(null)
  }, [announce, entityIndex, focusedNodeId, deleteEntity])

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!focusedNodeId) return
      const nodeEntity = entityIndex.get(focusedNodeId)
      if (!nodeEntity) return

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        addChildToNode(focusedNodeId)
        return
      }

      if (e.key === 'F2') {
        e.preventDefault()
        startEdit(focusedNodeId)
        return
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteFocusedNode()
      }
    },
    [focusedNodeId, entityIndex, addChildToNode, startEdit, deleteFocusedNode],
  )

  useEffect(() => {
    const container = canvasRef.current
    if (!container) return
    container.addEventListener('keydown', handleKeyDown)
    return () => {
      container.removeEventListener('keydown', handleKeyDown)
    }
  }, [handleKeyDown])

  const exportPng = useCallback(async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const element = canvas.querySelector<HTMLElement>('[role="tree"]') ?? canvas
    try {
      await exportElementAsPng(element, `mindmap-${todayStamp()}.png`)
    } catch (error) {
      log.error('Failed to export mind map as PNG', { error })
    }
  }, [])

  const tree = useMemo(() => {
    const root = entityIndex.get(rootId) || entities[0]
    if (!root) return null

    const build = (
      entity: typeof root,
      currentDepth: number,
      visited: Set<string>,
    ): TreeNode => {
      const children: TreeNode[] = []
      if (currentDepth > 0) {
        for (const link of entity.links) {
          if (visited.has(link.targetId)) continue
          const child = entityIndex.get(link.targetId)
          if (child) {
            children.push(
              build(child, currentDepth - 1, new Set([...visited, entity.id])),
            )
          }
        }
      }
      return {
        entity: { id: entity.id, name: entity.name, type: entity.type },
        children,
      }
    }
    return build(root, depth, new Set())
  }, [entityIndex, entities, rootId, depth])

  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set())

  const toggleNode = useCallback((id: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // Callbacks passed to the memoized rows are stable: an unstable identity
  // would defeat the memo comparator on every render (plan 264 #23).
  const handleFocusNode = useCallback((id: string) => { setFocusedNodeId(id) }, [])
  const handleOpenNode = useCallback(
    (id: string) => {
      selectEntity(id)
      setView('editor')
    },
    [selectEntity, setView],
  )
  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>, node: TreeNode, isExpanded: boolean) => {
      const hasChildren = node.children.length > 0
      // Modified Enter belongs to the canvas-level shortcuts (Ctrl/Cmd+Enter
      // adds a child): without this guard the treeitem navigated to the
      // editor on the same keypress (plan 264, finding 6). The event still
      // bubbles to the canvas handler. Shift is deliberately NOT swallowed:
      // Shift+Arrow*/Home/End keep moving focus here, and the canvas contract
      // never claims a Shift-modified key.
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        selectEntity(node.entity.id)
        setView('editor')
      }
      if (e.key === 'ArrowRight' && hasChildren && !isExpanded) {
        e.preventDefault()
        toggleNode(node.entity.id)
      }
      if (e.key === 'ArrowLeft' && hasChildren && isExpanded) {
        e.preventDefault()
        toggleNode(node.entity.id)
      }
      const items = treeItemsRef.current
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (!items) return
        const idx = Array.from(items).findIndex((el) => el.getAttribute('data-entity-id') === node.entity.id)
        if (idx >= 0 && idx < items.length - 1) items[idx + 1].focus()
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (!items) return
        const idx = Array.from(items).findIndex((el) => el.getAttribute('data-entity-id') === node.entity.id)
        if (idx > 0) items[idx - 1].focus()
      }
      if (e.key === 'Home') {
        e.preventDefault()
        if (items && items.length > 0) items[0].focus()
      }
      if (e.key === 'End') {
        e.preventDefault()
        if (items && items.length > 0) items[items.length - 1].focus()
      }
    },
    [selectEntity, setView, toggleNode],
  )

  const syncTree = useCallback(() => {
    setExpandedNodes(new Set())
    setSyncKey((k) => k + 1)
  }, [])

  useEffect(() => {
    treeItemsRef.current = canvasRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? null
  }, [tree, expandedNodes, syncKey])

  // Rendered rows mirror the renderer: the root is always expanded, deeper
  // nodes only when in expandedNodes.
  const visibleIds = useMemo(() => {
    const ids = new Set<string>()
    if (!tree) return ids
    const walk = (node: TreeNode, level: number) => {
      ids.add(node.entity.id)
      const expanded = level === 0 || expandedNodes.has(node.entity.id)
      if (expanded) for (const child of node.children) walk(child, level + 1)
    }
    walk(tree, 0)
    return ids
  }, [tree, expandedNodes])

  // Roving tabindex: the tree must be a single tab stop even before any pointer
  // interaction (APG treeview). The designated row is the focused node when it
  // is actually rendered, else the root. Deriving it keeps `focusedNodeId` as
  // the *interaction* target only - seeding that state would let Delete act on a
  // row the user never focused.
  const tabStopId =
    focusedNodeId && visibleIds.has(focusedNodeId) ? focusedNodeId : (tree?.entity.id ?? null)


  return (
    <div className={cn('flex h-full flex-col', VIEW_CONTAINER_CLASS)}>
      <ViewHeader
        icon={BrainCircuit}
        title={navT('nav.mindmap.title')}
        subtitle={t('mindmap.subtitle')}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card/50 px-5 py-2.5" role="toolbar" aria-label={t('mindmap.toolbar.ariaLabel')}>
        <select
          value={rootId}
          onChange={(e) => { setRootId(e.target.value) }}
          aria-label={t('mindmap.toolbar.rootLabel')}
          className="rounded-md border border-border bg-background px-2.5 py-1.5 text-label-lg font-medium text-ink-soft focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30 min-h-touch"
        >
          {entities.map((e) => (
            <option key={e.id} value={e.id}>
              {t('mindmap.toolbar.rootOption', e.name)}
            </option>
          ))}
        </select>

        <Divider />

        <div className="flex items-center gap-1.5">
          <Sliders className="h-3 w-3 text-ink-faint" />
          <span className="text-label text-ink-mute">{t('mindmap.toolbar.depthLabel')}</span>
          <input
            type="range"
            min={1}
            max={5}
            value={depth}
            onChange={(e) => { setDepth(Number(e.target.value)) }}
            aria-label={t('mindmap.toolbar.depthAriaLabel')}
            className="w-20 accent-saffron min-h-touch"
          />
          <span className="font-mono text-label text-ink">{depth}</span>
        </div>

        <MindMapToolbarActions
          focusedNodeId={focusedNodeId}
          canUndo={canUndo}
          canRedo={canRedo}
          compact={compact}
          onAddChild={addChildToNode}
          onRename={startEdit}
          onDelete={deleteFocusedNode}
          onUndo={undo}
          onRedo={redo}
          onToggleCompact={() => {
            setCompact(!compact)
            announce(announceT('announce.densityChanged', compact ? t('mindmap.density.comfortable') : t('mindmap.density.compact')))
          }}
          onSync={syncTree}
          onExportPng={exportPng}
        />
      </div>

      {/* Hint */}
      <div className="border-b border-border bg-muted/30 px-5 py-1.5 text-label text-ink-faint">
        <kbd className="rounded border border-border bg-background px-1 font-mono">Ctrl+Enter</kbd> {t('mindmap.hints.addChild')} ·{' '}
        <kbd className="rounded border border-border bg-background px-1 font-mono">F2</kbd> {t('mindmap.hints.rename')} ·{' '}
        <kbd className="rounded border border-border bg-background px-1 font-mono">Del</kbd> {t('mindmap.hints.delete')}
      </div>

      {/* Canvas */}
      <div ref={canvasRef} tabIndex={-1} className="flex-1 canvas-grid overflow-auto p-6">
        {tree ? (
          <div role="tree" aria-label={t('mindmap.tree.ariaLabel')} className="mx-auto max-w-3xl">
            <MindMapNode
              node={tree}
              level={0}
              position={1}
              siblingCount={1}
              density={density}
              reducedMotion={reducedMotion}
              expandedIds={expandedNodes}
              selectedEntityId={selectedEntityId ?? null}
              tabStopId={tabStopId}
              onFocusNode={handleFocusNode}
              onOpenNode={handleOpenNode}
              onToggleNode={toggleNode}
              onRowKeyDown={handleRowKeyDown}
            />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <ViewEmptyState
              icon={Plus}
              title={t('mindmap.empty.title')}
              body={t('mindmap.empty.body')}
              actionLabel={t('mindmap.empty.action')}
              actionIcon={Plus}
              onAction={() => { startNew() }}
              className="max-w-md"
            />
          </div>
        )}
      </div>

      {/* Summary */}
      <div className="border-t border-border bg-card/50 px-5 py-2 text-label text-ink-faint">
        {tree
          ? [
              `${t('mindmap.status.root')}: ${tree.entity.name}`,
              t('mindmap.status.children', String(tree.children.length)),
              t('mindmap.status.depth', String(depth)),
              t('mindmap.density.status', densityLabel),
            ].join(' · ')
          : t('mindmap.status.empty')}
      </div>

      {/* Mobile inspector: floating "Inspect" button + bottom sheet, visible
          only below `wide` where the desktop sidebar inspector is hidden. */}
      <MobileInspectorSheet />
    </div>
  )
}

