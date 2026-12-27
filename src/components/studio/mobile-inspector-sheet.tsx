'use client'

import { useStudioStore } from '@/lib/studio/store'
import { useState } from 'react'
import { PanelTopOpen } from 'lucide-react'
import { Overlay } from '@/components/studio/ui/overlay'
import { translate as graphT } from '@/lib/i18n/messages/graph'
import { translate as panelT } from '@/lib/i18n/messages/panel'
import { InspectorContent } from './inspector-content'
import { PanelCloseButton } from './right-panel-close-button'

/**
 * Mobile graph/mind-map inspector (#1460, Plan 286).
 *
 * Below the `wide` breakpoint the desktop right-panel inspector is hidden
 * (`hidden … wide:flex`), leaving narrow-screen users unable to inspect a
 * selected node's connections, backlinks, or actions. This component provides
 * a floating "Inspect" button (visible only below `wide` and only when an
 * entity is selected) that opens an accessible bottom sheet via the existing
 * `Overlay` primitive (`sheet-bottom` variant: focus trap, scroll lock,
 * Escape, focus restoration — ADR 014).
 *
 * The sheet renders the same `InspectorContent` as the desktop sidebar — no
 * forked deletion/link/suggestion logic, same canonical entity ID.
 *
 * The trigger is an explicit user action rather than auto-open-on-select so
 * pan/zoom gestures on the graph canvas are never interrupted.
 */
export const MobileInspectorSheet = () => {
  const selectedEntityId = useStudioStore((s) => s.selectedEntityId)
  const [open, setOpen] = useState(false)

  // No selection → no trigger. The desktop panel falls back to the first
  // entity; on mobile an explicit selection is required before inspection
  // makes sense (issue #1460: "Do not automatically select the first entity
  // in empty state").
  if (!selectedEntityId) return null

  return (
    <>
      {/* Floating trigger — visible only below the `wide` breakpoint where
          the desktop sidebar inspector is hidden. */}
      <button
        onClick={() => {
          setOpen(true)
        }}
        className="fixed bottom-20 right-4 z-40 flex min-h-touch items-center gap-2 rounded-full bg-primary px-4 py-2 text-label-lg font-semibold text-primary-foreground shadow-lg transition-opacity hover:opacity-90 press-scale focus-ring wide:hidden"
        aria-label={graphT('graph.inspector.inspectAction')}
      >
        <PanelTopOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
        {graphT('graph.inspector.inspectAction')}
      </button>

      <Overlay
        open={open}
        onClose={() => {
          setOpen(false)
        }}
        variant="sheet-bottom"
        aria-label={panelT('panel.inspector.title')}
        className="flex max-h-[80dvh] flex-col bg-background"
      >
        {/* Sheet header with title and close affordance. The Overlay provides
            Escape and backdrop-click close; this button is the visible one. */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="font-serif text-body font-semibold text-ink">
            {panelT('panel.inspector.title')}
          </h2>
          <PanelCloseButton
            onClose={() => {
              setOpen(false)
            }}
          />
        </div>

        {/* Same content as the desktop sidebar inspector. */}
        <InspectorContent
          onDeleted={() => {
            setOpen(false)
          }}
        />
      </Overlay>
    </>
  )
}
