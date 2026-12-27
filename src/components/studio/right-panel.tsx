'use client'

import { useStudioStore } from '@/lib/studio/store'
import { translate as panelT } from '@/lib/i18n/messages/panel'
import { useCallback } from 'react'
import { CitationsPanel } from './right-panel-citations'
import { PanelCloseButton } from './right-panel-close-button'
import { EntitySearchPanel } from './entity-search-panel'
import { InspectorContent } from './inspector-content'

/** Shared width for every right-panel aside — one value, no per-view reflow (#868). */
const PANEL_WIDTH_CLASS = 'w-[320px]' as const

const SearchPanel = ({
  onCreateEntity,
  onClose,
}: {
  onCreateEntity?: (name: string) => void
  onClose: () => void
}) => {
  return (
    <aside className={`hidden h-full ${PANEL_WIDTH_CLASS} shrink-0 flex-col border-l border-border bg-background wide:flex`}>
      <div className="border-b border-border px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="font-serif text-body font-semibold text-ink">{panelT('panel.search.title')}</h2>
          <PanelCloseButton onClose={onClose} />
        </div>
      </div>
      <EntitySearchPanel density="panel" onCreateEntity={onCreateEntity} />
    </aside>
  )
}

/**
 * Inspector panel showing details, connections, backlinks, and actions for
 * the selected node. Thin wrapper around `InspectorContent` (#1460, Plan 286)
 * — the content is shared with the mobile bottom sheet so both surfaces render
 * the same data against the same canonical entity ID.
 */
const InspectorPanel = ({ onClose }: { onClose: () => void }) => {
  return (
    <aside className={`hidden h-full ${PANEL_WIDTH_CLASS} shrink-0 flex-col border-l border-border bg-background wide:flex`}>
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="font-serif text-body font-semibold text-ink">{panelT('panel.inspector.title')}</h2>
        <PanelCloseButton onClose={onClose} />
      </div>
      <InspectorContent />
    </aside>
  )
}

/** Right sidebar panel that switches between search, inspector, and citations based on the active view. */
export const RightPanel = () => {
  const currentView = useStudioStore((s) => s.currentView)
  const rightPanelOpen = useStudioStore((s) => s.rightPanelOpen)
  const chat = useStudioStore((s) => s.chat)
  const entities = useStudioStore((s) => s.entities)
  const startNew = useStudioStore((s) => s.startNew)
  const setRightPanelOpen = useStudioStore((s) => s.setRightPanelOpen)
  const handleClose = useCallback(() => {
    setRightPanelOpen(false)
  }, [setRightPanelOpen])

  if (!rightPanelOpen) return null

  // Contextual content per view
  if (currentView === 'graph' || currentView === 'mindmap') {
    return <InspectorPanel onClose={handleClose} />
  }
  if (currentView === 'chat' || currentView === 'ai') {
    const hasCitations = chat.some((m) => m.citations && m.citations.length > 0)
    if (!hasCitations) return <SearchPanel onCreateEntity={() => startNew()} onClose={handleClose} />
    return <CitationsPanel chat={chat} entities={entities} onClose={handleClose} />
  }

  return <SearchPanel onCreateEntity={() => startNew()} onClose={handleClose} />
}
