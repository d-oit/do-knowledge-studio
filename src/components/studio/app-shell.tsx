'use client'

import { useStudioStore } from '@/lib/studio/store'
import type { ViewId } from '@/lib/studio/types'
import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { Sidebar } from './sidebar'
import { Topbar } from './topbar'
import { CommandPalette } from './command-palette'
import { RightPanel } from './right-panel'
import { MobileDrawer } from './mobile-drawer'
import { ShortcutsDialog } from './shortcuts-dialog'
import { HomeView } from './views/home-view'
import { EditorView } from './views/editor-view'
import { LibraryView } from './views/library-view'
import { TimelineView } from './views/timeline-view'
import { ErrorBoundary } from './error-boundary'
import { ViewErrorBoundary } from './view-error-boundary'
import { GlobalRuntimeHandlers } from './global-runtime-handlers'
import { Skeleton } from './ui/skeleton'
import { startViewHashSync } from '@/lib/studio/view-hash-sync'
import { translate as navT } from '@/lib/i18n/messages/nav'
import { translate as timelineT } from '@/lib/i18n/messages/timeline'
import { readQuarantine, type QuarantineRecord } from '@/lib/studio/hydration-quarantine'
import {
  getHydrationRefusal,
  subscribeToHydrationRefusal,
  type HydrationRefusal,
} from '@/lib/studio/hydration-guard'
import { QuarantineBanner } from './views/quarantine-banner'
import { RecoveryBanner } from './views/recovery-banner'
import { StorageStatusBanner } from './views/storage-status-banner'
import { OnboardingGate } from './views/onboarding-gate'
import { QuickCaptureGate } from './views/quick-capture-panel'
import { WorkspaceLockGate } from './views/workspace-lock-gate'
import { AutoBackupReminder } from './views/auto-backup-reminder'
import { useAutoBackup } from './views/use-auto-backup'
import { useAtRestSessionStatus } from '@/lib/studio/use-at-rest-session'
import {
  describeRecoverySnapshot,
  subscribeToRecoveryAvailability,
  type RecoverySnapshotSummary,
} from '@/lib/studio/recovery-helpers'
import { logger } from '@/lib/logging/logger'
import { restoreDeviceIdentity, subscribeDeviceIdentityRecovery } from '@/lib/sync/device-identity'

/** Subsystem tag for app-shell and view-boundary logs. */
const log = logger.child({ area: 'shell' })

const GraphView = lazy(() => import('./views/graph-view').then((m) => ({ default: m.GraphView })))
const MindMapView = lazy(() => import('./views/mindmap-view').then((m) => ({ default: m.MindMapView })))
const AIHarnessView = lazy(() => import('./views/ai-harness-view').then((m) => ({ default: m.AIHarnessView })))
const TrizView = lazy(() => import('./views/triz-view').then((m) => ({ default: m.TrizView })))
const ExportView = lazy(() => import('./views/export-view').then((m) => ({ default: m.ExportView })))
const SyncView = lazy(() => import('./views/sync-view').then((m) => ({ default: m.SyncView })))
const SettingsView = lazy(() => import('./views/settings-view').then((m) => ({ default: m.SettingsView })))
const ChatView = lazy(() => import('./views/chat-view').then((m) => ({ default: m.ChatView })))

/** Loading skeleton placeholder shown while lazy-loaded views are being fetched. */
function ViewLoader() {
  return (
    <div className="space-y-4 p-6">
      <Skeleton className="h-6 w-48" />
      <div className="space-y-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-3/4" />
      </div>
      <div className="grid grid-cols-3 gap-4 pt-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    </div>
  )
}

/**
 * View id → display name. Held in a Map so the lookup is a method call rather
 * than dynamic property access on an object (static-analysis object-injection
 * sink), while staying a single table instead of a per-view switch.
 */
const VIEW_NAMES = new Map<ViewId, string>([
  ['home', navT('nav.home.label')],
  ['editor', navT('nav.editor.label')],
  ['library', navT('nav.library.label')],
  ['timeline', timelineT('timeline.nav.label')],
  ['graph', navT('nav.graph.label')],
  ['mindmap', navT('nav.mindmap.label')],
  ['chat', navT('nav.chat.label')],
  ['ai', navT('nav.ai.label')],
  ['triz', navT('nav.triz.label')],
  ['export', navT('nav.export.label')],
  ['sync', navT('nav.sync.label')],
  ['settings', navT('nav.settings.label')],
])

/** Returns a human-readable display name for a given view ID. */
const getViewName = (view: ViewId): string => VIEW_NAMES.get(view) ?? ''

/** Pairs a view id with its element for the router's lookup table. */
const viewEntry = (id: ViewId, element: React.ReactNode): [ViewId, React.ReactNode] => [
  id,
  element,
]

/**
 * Total view → element map. A Map (rather than a Record) keeps the router's
 * lookups off dynamic property access while still collapsing the per-view
 * boolean chain into one branch, so the router's complexity stays at 1.
 * Entries go through {@link viewEntry} so the JSX lives in call arguments
 * rather than as bare array elements (which require React keys).
 */
const VIEW_ELEMENTS = new Map<ViewId, React.ReactNode>([
  viewEntry('home', <HomeView />),
  viewEntry('editor', null), // Needs the editingEntityId key — handled in ViewRouter.
  viewEntry('library', <LibraryView />),
  viewEntry('timeline', <TimelineView />),
  viewEntry('graph', <GraphView />),
  viewEntry('mindmap', <MindMapView />),
  viewEntry('chat', <ChatView />),
  viewEntry('ai', <AIHarnessView />),
  viewEntry('triz', <TrizView />),
  viewEntry('export', <ExportView />),
  viewEntry('sync', <SyncView />),
  viewEntry('settings', <SettingsView />),
])

/**
 * Stand-in for the Sync view while hydration was refused.
 *
 * SyncView can join a room, resync, and resolve conflicts, all of which act on
 * the store. After a refusal that store is a seed workspace which never held
 * the user's corpus, so any of those actions would publish or overwrite a real
 * library with demo data. The global recovery alert above stays visible; this
 * only replaces the view body.
 */
const SyncUnavailable = () => (
  <div role="status" data-testid="sync-unavailable" className="mx-auto max-w-5xl px-6 py-6 lg:px-10 lg:py-8">
    <h2 className="font-serif text-lg font-semibold text-ink">Sync is unavailable</h2>
    <p className="mt-2 text-body-sm text-ink-soft">
      Your library could not be loaded, so this session is working on temporary data. Syncing
      would publish that temporary library and overwrite the real one in your other tabs. Sync
      returns by itself once this page loads a library it can read.
    </p>
  </div>
)

/** Renders the active view inside the error/suspense boundaries. */
const ViewRouter = ({
  currentView,
  editingEntityId,
  syncBlocked,
  onError,
}: {
  currentView: ViewId
  editingEntityId: string | null
  syncBlocked: boolean
  onError: (error: Error, errorInfo: React.ErrorInfo) => void
}) => {
  const activeView =
    currentView === 'sync' && syncBlocked ? (
      <SyncUnavailable />
    ) : currentView === 'editor' ? (
      <EditorView key={editingEntityId || 'new'} />
    ) : (
      VIEW_ELEMENTS.get(currentView)
    )
  return (
    <ErrorBoundary key={currentView}>
      <ViewErrorBoundary viewName={getViewName(currentView)} onError={onError}>
        <Suspense fallback={<ViewLoader />}>{activeView}</Suspense>
      </ViewErrorBoundary>
    </ErrorBoundary>
  )
}

/**
 * Subscribes to the hydration refusal status.
 *
 * Initialized to null and filled in an effect, never from `getHydrationRefusal`
 * during render: the refusal status only exists in the browser, so reading it
 * while rendering makes the server output (no alert) differ from the first
 * client pass (alert present). That mismatch forces React to discard the
 * server-rendered tree (plans/149 §4).
 *
 * A refusal can also land after mount (a late or manual `rehydrate()`), which
 * is why this subscribes instead of reading once — both the Yjs gate and the
 * Sync gate must react rather than snapshot the status at first render.
 */
const useHydrationRefusal = (): HydrationRefusal | null => {
  const [refusal, setRefusal] = useState<HydrationRefusal | null>(null)
  useEffect(() => {
    // Re-read on subscribe: the status may have changed between render and
    // the effect running.
    setRefusal(getHydrationRefusal())
    return subscribeToHydrationRefusal(() => {
      setRefusal(getHydrationRefusal())
    })
  }, [])
  return refusal
}

/**
 * Global recovery alerts, mounted above every view.
 *
 * A refused persistence envelope used to be reported only inside the lazy
 * Export view, so a user whose library failed to hydrate landed on Home
 * looking at the demo seed set with no sign their data existed. Both alerts
 * are shown when both apply: the quarantined copy and the currently refused
 * bytes can be different envelopes, and each needs its own way out.
 *
 * State is initialized in an effect rather than during render so SSR and the
 * first client pass produce identical markup, and refreshed on
 * `onFinishHydration` so a late rehydration is picked up too.
 */
const RecoveryAlerts = ({ refusal }: { refusal: HydrationRefusal | null }) => {
  const [record, setRecord] = useState<QuarantineRecord | null>(null)
  const [snapshot, setSnapshot] = useState<RecoverySnapshotSummary | null>(null)

  const refreshRecord = useCallback(() => {
    setRecord(readQuarantine())
  }, [])

  const refreshSnapshot = useCallback(() => {
    setSnapshot(describeRecoverySnapshot())
  }, [])

  useEffect(() => {
    refreshRecord()
    refreshSnapshot()
    // A late or manual rehydrate can refuse after mount, so the quarantine
    // record is re-read on hydration completion rather than captured once. The
    // pre-import snapshot is refreshed on the same signal so an import that
    // lands before hydration finishes still offers its restore.
    return useStudioStore.persist.onFinishHydration(() => {
      refreshRecord()
      refreshSnapshot()
    })
  }, [refreshRecord, refreshSnapshot])

  // A snapshot is written inside a store action, long after this component
  // mounted, so the initial read alone would never learn that an import just
  // made one available.
  useEffect(() => subscribeToRecoveryAvailability(refreshSnapshot), [refreshSnapshot])

  if (record === null && refusal === null && snapshot === null) return null

  return (
    <div className="mx-auto max-w-5xl px-6 pt-6 lg:px-10">
      {/* Deliberately withheld while a refusal blocks writes: a restore here
          would swap the corpus in memory, be dropped on the way to storage, and
          consume the snapshot — the user would be told the library came back and
          then lose it on reload. */}
      {refusal === null && snapshot && <RecoveryBanner summary={snapshot} />}
      {record && <QuarantineBanner kind="preserved" record={record} />}
      {refusal?.preserved === false && (
        <QuarantineBanner kind="unpreserved" reason={refusal.reason} raw={refusal.raw} />
      )}
    </div>
  )
}

/** Root application shell composing sidebar, topbar, view router, right panel, and overlays. */
export const AppShell = () => {
  useAutoBackup()
  const currentView = useStudioStore((s) => s.currentView)
  const editingEntityId = useStudioStore((s) => s.editingEntityId)
  const [appReady, setAppReady] = useState(false)
  const refusal = useHydrationRefusal()
  const atRestStatus = useAtRestSessionStatus()
  const workspaceBlocked = atRestStatus === 'locked' || atRestStatus === 'transitioning'

  // Bind the cross-tab writer lease to the at-rest session lifecycle
  // (#1453 PR 2). Acquires the lease on unlock, releases on lock, disable,
  // or page teardown. Client-only: AppShell never renders during SSR or in
  // unit tests that import store modules directly.
  useEffect(() => {
    let unbind: (() => void) | undefined
    // PR Lens review: guard against the dynamic import resolving after
    // unmount — without this, the binding would leak past cleanup.
    let cancelled = false
    void import('@/lib/studio/writer-lease-session').then((mod) => {
      if (cancelled) return
      unbind = mod.bindWriterLeaseToSession()
    })
    return () => {
      cancelled = true
      unbind?.()
    }
  }, [])

  useEffect(() => {
    if (getHydrationRefusal() !== null) return
    return startViewHashSync()
  }, [refusal])

  // The Yjs bridge must not start when hydration has been refused. It would
  // merge inbound peer updates into a seed workspace and publish that seed
  // corpus outward, replacing the real library in the shared document.
  //
  // The gate reads the LIVE status rather than `refusal` from render state:
  // the hook starts at null (so SSR markup matches) and fills in from an
  // effect. Re-running this effect on status changes prevents a pending import
  // from starting the bridge or stops a bridge that has already started.
  useEffect(() => {
    if (getHydrationRefusal() !== null) return

    let active = true
    let stopBridge = (): void => {}
    let retrySubscribed = false
    let unsubscribeRetry = (): void => {}
    const bridgeModule = import('@/lib/sync/bridge')
    const startBridge = async (): Promise<void> => {
      try {
        const { startBidirectionalSync } = await bridgeModule
        await restoreDeviceIdentity()
        if (!active || getHydrationRefusal() !== null) return
        if (retrySubscribed) {
          unsubscribeRetry()
          retrySubscribed = false
        }
        stopBridge = startBidirectionalSync()
      } catch (error) {
        if (!active) return
        log.error('Could not load the Yjs bridge', { error })
        if (retrySubscribed) return
        retrySubscribed = true
        // SyncView init/join retries recovery; a fresh success re-arms the
        // global bridge instead of leaving a joined but dead session.
        unsubscribeRetry = subscribeDeviceIdentityRecovery(() => { void startBridge() })
      }
    }
    void startBridge()

    return () => {
      active = false
      if (retrySubscribed) unsubscribeRetry()
      stopBridge()
    }
  }, [refusal])

  // Readiness hook for the E2E `waitForAppReady` helper. React flushes child
  // effects before parent effects, so once this flag is set every descendant
  // listener (the Ctrl+K handler in CommandPalette, Escape handlers, ...) has
  // been bound. It is set from an effect rather than rendered during hydration,
  // so server and client markup still match on the first pass (plans/149 §4).
  useEffect(() => {
    setAppReady(true)
  }, [])

  const handleViewError = React.useCallback(
    (error: Error, _errorInfo: React.ErrorInfo) => {
      log.error('View error', { error, view: currentView })
    },
    [currentView],
  )

  return (
    // `paddingTop` reserves the fixed offline banner's measured height
    // (`--offline-banner-height`, published by OfflineIndicator). Without it the
    // banner covers the topbar and its controls stop taking clicks while
    // offline. Unset on the server, so both renders agree at 0px.
    <div
      className="flex h-dvh w-full overflow-hidden bg-background text-foreground"
      style={{ paddingTop: 'var(--offline-banner-height, 0px)' }}
      data-app-ready={appReady ? 'true' : undefined}
    >
      <WorkspaceLockGate />
      {workspaceBlocked ? null : (
        <>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[1000] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:ring-2 focus:ring-saffron focus:ring-offset-2 focus:ring-offset-background"
          >
            {navT('nav.shell.skipToContent')}
          </a>
          {/* Window-level listeners exist only while the workspace is open;
              locking unmounts them together with every corpus-bearing view. */}
          <GlobalRuntimeHandlers />
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <Topbar />
            <main id="main-content" className="flex min-h-0 flex-1">
              <div className="min-w-0 flex-1 overflow-y-auto">
                {/* Above the view router and inside the scrollable main column, so
                    the alert is on every view and scrolls with the content rather
                    than overlaying or trapping the workspace. */}
                <RecoveryAlerts refusal={refusal} />
                {/* Persistent unsaved-changes banner while canonical writes fail (#1326). */}
                <StorageStatusBanner />
                <AutoBackupReminder />
                <ViewRouter
                  currentView={currentView}
                  editingEntityId={editingEntityId}
                  syncBlocked={refusal !== null}
                  onError={handleViewError}
                />
              </div>
              <RightPanel />
            </main>
            <footer role="contentinfo" className="border-t border-border px-5 py-2 text-label text-ink-faint">
              Knowledge Studio — local-first knowledge engine
            </footer>
          </div>
          <CommandPalette
            onEntitySelect={(id) => {
              useStudioStore.getState().startEdit(id)
            }}
          />
          <MobileDrawer />
          <ShortcutsDialog />
          <OnboardingGate />
          <QuickCaptureGate />
        </>
      )}
    </div>
  )
}