'use client'

import { memo, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { getEntityTypeMeta } from '@/lib/studio/entity-types'
import { cn } from '@/lib/utils'
import { translate as t } from '@/lib/i18n/messages/mindmap'
import type { MindMapDensity } from './mindmap-density'

/** One rendered mind-map row and its (possibly collapsed) subtree. */
export interface TreeNode {
  entity: { id: string; name: string; type: string }
  children: TreeNode[]
  expanded: boolean
}

/** Returns inline CSS for indenting a mind map tree node by level. */
const getNodeIndentStyle = (level: number, indentPx: number): React.CSSProperties => ({
  paddingLeft: `${level * indentPx}px`,
})

/** Everything a row needs that does not change per node. */
export interface MindMapNodeProps {
  node: TreeNode
  level: number
  position: number
  siblingCount: number
  density: MindMapDensity
  reducedMotion: boolean
  /** Ids of explicitly expanded nodes; the root is always expanded. */
  expandedIds: ReadonlySet<string>
  selectedEntityId: string | null
  tabStopId: string | null
  onFocusNode: (id: string) => void
  onOpenNode: (id: string) => void
  onToggleNode: (id: string) => void
  onRowKeyDown: (event: KeyboardEvent<HTMLElement>, node: TreeNode, isExpanded: boolean) => void
}

/**
 * One mind-map treeitem, extracted from the view's recursive render closure
 * (plan 264 #23).
 *
 * The memo comparator prunes only when `expandedIds` keeps its identity: if
 * expansion changed, every node must re-render because a skipped parent would
 * never pass the new set to its descendants. What it does prune is the rest of
 * the view's state churn (focus moves, selection, sync ticks): a row whose own
 * selected/tab-stop booleans are unchanged is not re-rendered.
 */
export const MindMapNode = memo(
  function MindMapNode({
    node,
    level,
    position,
    siblingCount,
    density,
    reducedMotion,
    expandedIds,
    selectedEntityId,
    tabStopId,
    onFocusNode,
    onOpenNode,
    onToggleNode,
    onRowKeyDown,
  }: MindMapNodeProps): ReactNode {
    const meta = getEntityTypeMeta(node.entity.type)
    // The root is always expanded, so the tree never opens fully collapsed.
    const isExpanded = level === 0 || expandedIds.has(node.entity.id)
    const hasChildren = node.children.length > 0

    return (
      <div className="relative">
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: level * 0.05 }}
          className="flex items-center"
          style={getNodeIndentStyle(level, density.indentPx)}
        >
          <div
            role="treeitem"
            data-entity-id={node.entity.id}
            // APG: selection is distinct from focus. `tabIndex` is roving: the
            // focused node while it is rendered, else the root, so the tree is
            // always a single tab stop; `aria-selected` follows the STORE
            // selection, which can also change from the right panel or search.
            tabIndex={tabStopId === node.entity.id ? 0 : -1}
            aria-selected={selectedEntityId === node.entity.id}
            // Collapsed subtrees are not rendered, so treeitem containers alone
            // cannot convey nesting reliably; without aria-level a screen reader
            // announces each node at the same depth and the hierarchy is lost.
            aria-level={level + 1}
            aria-posinset={position}
            aria-setsize={siblingCount}
            aria-expanded={hasChildren ? isExpanded : undefined}
            onFocus={() => { onFocusNode(node.entity.id) }}
            onClick={() => { onOpenNode(node.entity.id) }}
            onKeyDown={(e) => { onRowKeyDown(e, node, isExpanded) }}
            className={cn(
              'group flex flex-1 cursor-pointer items-center gap-2 rounded-md border bg-card pr-3 transition-all hover:border-saffron/40 hover:shadow-sm',
              density.nodePaddingY,
              level === 0
                ? cn('border-saffron/40', density.rootPaddingX)
                : cn('border-border', density.nodePaddingX),
            )}
          >
            {hasChildren ? (
              <button
                onClick={(e) => { e.stopPropagation(); onToggleNode(node.entity.id) }}
                className="mr-1 min-h-touch min-w-touch rounded p-0.5 text-ink-faint transition-colors hover:text-ink focus-ring"
                aria-label={isExpanded ? t('mindmap.node.collapse') : t('mindmap.node.expand')}
                tabIndex={-1}
              >
                {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            ) : (
              <span className="mr-1 inline-block min-h-touch min-w-touch" aria-hidden="true" />
            )}

            <span className={cn('h-2 w-2 rounded-full', meta.dot)} />
            <span className={cn(
              'truncate font-medium',
              level === 0
                ? cn('font-serif text-ink', density.rootLabelSize)
                : cn('text-ink-soft', density.nestedLabelSize),
            )}>{node.entity.name}</span>
            <span
              className={cn(
                'rounded bg-muted px-1.5 py-0 text-badge uppercase tracking-wide text-ink-faint',
                density.badgeScale,
              )}
            >
              {meta.label}
            </span>
          </div>
        </motion.div>

        {/* Connector line */}
        {level === 0 && hasChildren && isExpanded && (
          <div className={cn('mt-1 w-px bg-border', density.connectorInset, density.connectorHeight)} />
        )}

        <AnimatePresence>
          {isExpanded && hasChildren && (
            <motion.div
              initial={reducedMotion ? false : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.2 }}
              // APG: a parent's children belong to an element with role=group.
              // "Owned element" is defined as any DOM DESCENDANT, so this
              // sibling placement is conformant; the wrapper div would have to
              // become the treeitem's child to read as a literal nesting, and
              // that would break the connector/sticky layout for no a11y gain.
              role="group"
              className={cn('border-l border-border', density.connectorInset, density.railPadding, density.siblingGap)}
            >
              {node.children.map((child, i) => (
                <MindMapNode
                  key={child.entity.id}
                  node={child}
                  level={level + 1}
                  position={i + 1}
                  siblingCount={node.children.length}
                  density={density}
                  reducedMotion={reducedMotion}
                  expandedIds={expandedIds}
                  selectedEntityId={selectedEntityId}
                  tabStopId={tabStopId}
                  onFocusNode={onFocusNode}
                  onOpenNode={onOpenNode}
                  onToggleNode={onToggleNode}
                  onRowKeyDown={onRowKeyDown}
                />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    )
  },
  (prev, next) =>
    // Expansion drives the whole subtree: only prune when the set itself did
    // not change, so a skipped parent can never hide a descendant's update.
    prev.expandedIds === next.expandedIds &&
    prev.node === next.node &&
    prev.level === next.level &&
    prev.position === next.position &&
    prev.siblingCount === next.siblingCount &&
    prev.density === next.density &&
    prev.reducedMotion === next.reducedMotion &&
    prev.onFocusNode === next.onFocusNode &&
    prev.onOpenNode === next.onOpenNode &&
    prev.onToggleNode === next.onToggleNode &&
    prev.onRowKeyDown === next.onRowKeyDown &&
    (prev.selectedEntityId === prev.node.entity.id) === (next.selectedEntityId === next.node.entity.id) &&
    (prev.tabStopId === prev.node.entity.id) === (next.tabStopId === next.node.entity.id),
)
