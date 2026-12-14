'use client'

/**
 * Filterable one-row-per-claim list shown by the library while claims mode is
 * active (#1343). Rows derive from the live claim corpus plus an entity
 * lookup map, so they stay independent of the library's entity filters; the
 * list's own filters and scroll position live in the ui-slice for the
 * session, which is what Back restores after landing on a claim.
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, ExternalLink, Quote, Search, X } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import type { Claim } from '@/lib/studio/types'
import { VerificationBadge } from './editor-claims-panel'
import { translate as claimsT } from '@/lib/i18n/messages/claims'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import { cn } from '@/lib/utils'

/** A claim row whose owner is gone still names the problem instead of hiding it. */
const OWNER_MISSING_TONE = 'text-amber-700 dark:text-amber-400'

/** Minimum overflow (px) before an ancestor counts as the view scroller. */
const SCROLL_EPSILON = 1

/** Case-insensitive statement-substring match used by the query filter. */
const matchesStatement = (claim: Claim, query: string): boolean =>
  claim.statement.toLowerCase().includes(query)

/**
 * Nearest scrollable ancestor of a node. The shell's view column is the
 * scroll container, so the walk-up is how the list reaches the element whose
 * position Back must restore. Returns null in environments without layout
 * (jsdom), where the restore simply never applies.
 */
const findViewScroller = (node: HTMLElement | null): HTMLElement | null => {
  let el = node?.parentElement ?? null
  while (el && el !== document.body) {
    if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + SCROLL_EPSILON) return el
    el = el.parentElement
  }
  return null
}

/** One claim row: statement plus owner, verification, confidence, and source. */
const ClaimListRow = ({
  claim,
  ownerName,
  ownerMissing,
  onOpen,
}: {
  claim: Claim
  ownerName: string | null
  ownerMissing: boolean
  onOpen: (claim: Claim) => void
}) => (
  <li>
    <button
      type="button"
      onClick={() => { onOpen(claim) }}
      className="w-full rounded-md border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-saffron/40 hover:bg-saffron-soft/30 focus-ring"
    >
      <p className="font-serif text-body-sm italic leading-relaxed text-ink">
        &ldquo;{claim.statement}&rdquo;
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {ownerMissing ? (
          <span className={cn('text-caption font-medium', OWNER_MISSING_TONE)}>
            {libraryT('library.claims.ownerLabel')}: {libraryT('library.claims.ownerMissing')}
          </span>
        ) : (
          <span className="text-caption text-ink-mute">
            <span className="font-medium uppercase tracking-wide text-ink-faint">
              {libraryT('library.claims.ownerLabel')}
            </span>{' '}
            {ownerName}
          </span>
        )}
        <VerificationBadge status={claim.verification} />
        <span className="flex items-center gap-1.5">
          <span className="text-caption font-medium uppercase tracking-wide text-ink-faint">
            {claimsT('claims.confidenceLabel')}
          </span>
          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-saffron"
              style={{ width: `${Math.round(claim.confidence * 100)}%` }}
            />
          </span>
          <span className="font-mono text-caption text-ink-mute">
            {Math.round(claim.confidence * 100)}%
          </span>
        </span>
        {claim.source && (
          <span className="flex items-center gap-1 text-caption text-ink-faint">
            <ExternalLink className="h-2.5 w-2.5" />
            {claim.source}
          </span>
        )}
      </div>
    </button>
  </li>
)

/** Library claims-list session: filters, rows, and the exit back to browsing. */
export const LibraryClaimsList = () => {
  const claims = useStudioStore((s) => s.claims)
  const entities = useStudioStore((s) => s.entities)
  const claimsListQuery = useStudioStore((s) => s.claimsListQuery)
  const setClaimsListQuery = useStudioStore((s) => s.setClaimsListQuery)
  const claimsListStatus = useStudioStore((s) => s.claimsListStatus)
  const setClaimsListStatus = useStudioStore((s) => s.setClaimsListStatus)
  const claimsListEntityId = useStudioStore((s) => s.claimsListEntityId)
  const setClaimsListEntityId = useStudioStore((s) => s.setClaimsListEntityId)
  const exitClaimsList = useStudioStore((s) => s.exitClaimsList)
  const openClaimInEditor = useStudioStore((s) => s.openClaimInEditor)

  const rootRef = useRef<HTMLElement>(null)
  const handoffRan = useRef(false)

  const entityNames = useMemo(
    () => new Map(entities.map((entity) => [entity.id, entity.name])),
    [entities],
  )

  const rows = useMemo(
    () =>
      claims.filter(
        (claim) =>
          (claimsListStatus === 'all' || claim.verification === claimsListStatus) &&
          (!claimsListEntityId || claim.entityId === claimsListEntityId) &&
          matchesStatement(claim, claimsListQuery.trim().toLowerCase()),
      ),
    [claims, claimsListQuery, claimsListStatus, claimsListEntityId],
  )

  // One-shot handoff (#1340 pattern): a claim target seeded by openClaimsList
  // (timeline or review entries) opens its owning note here; the editor's
  // claims panel then consumes the target to reveal the exact claim. Running
  // in a layout effect keeps the intermediate library frame unpainted. A
  // target whose claim vanished in the meantime toasts instead of navigating.
  // Layout effect: the hop happens before the intermediate library frame
  // paints, so handing off from the timeline or review lands directly on the
  // claim in the editor. The list never renders during SSR (claims mode is
  // client-only session state), so the layout effect is safe here.
  useLayoutEffect(() => {
    if (handoffRan.current) return
    handoffRan.current = true
    const store = useStudioStore.getState()
    const target = store.pendingClaimTarget
    if (!target) return
    const outcome = store.openClaimInEditor(target)
    if (outcome === 'missing') {
      toast.error(libraryT('library.claims.targetMissing'))
      store.clearPendingClaimTarget()
    } else if (outcome === 'orphan') {
      toast.error(libraryT('library.claims.ownerMissingToast'))
      store.clearPendingClaimTarget()
    }
  }, [])

  // Save the scroll position of the shell's view column so Back restores the
  // exact list position. The scroller is found per mount; with no layout
  // (jsdom) there is nothing to save or restore.
  useLayoutEffect(() => {
    const scroller = findViewScroller(rootRef.current)
    if (!scroller) return
    const saved = useStudioStore.getState().claimsListScrollTop
    if (saved > 0) scroller.scrollTop = saved
    let raf: number | null = null
    const onScroll = () => {
      if (raf !== null) return
      raf = requestAnimationFrame(() => {
        raf = null
        useStudioStore.getState().setClaimsListScrollTop(scroller.scrollTop)
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (raf !== null) cancelAnimationFrame(raf)
      useStudioStore.getState().setClaimsListScrollTop(scroller.scrollTop)
    }
  }, [])

  /** Toasts usefully instead of opening a blank editor when the target is gone. */
  const handleOpenClaim = (claim: Claim) => {
    const outcome = openClaimInEditor(claim.id)
    if (outcome === 'missing') toast.error(libraryT('library.claims.targetMissing'))
    if (outcome === 'orphan') toast.error(libraryT('library.claims.ownerMissingToast'))
  }

  /** Resets every claims-list filter (query, verification, owner scope). */
  const clearClaimFilters = () => {
    setClaimsListQuery('')
    setClaimsListStatus('all')
    setClaimsListEntityId(null)
  }

  const ownerName = claimsListEntityId ? entityNames.get(claimsListEntityId) ?? null : null

  return (
    <section ref={rootRef} className="mb-8">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-serif text-lg font-semibold text-ink">
          <Quote className="h-4 w-4 text-saffron" />
          {libraryT('library.claims.title')}
          <span className="rounded-full bg-muted px-2 py-0 text-caption font-semibold text-ink-mute">
            {libraryT('library.claims.count', String(rows.length))}
          </span>
        </h2>
        <button
          type="button"
          onClick={exitClaimsList}
          className="flex min-h-touch items-center gap-1.5 rounded-md border border-border bg-background px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {libraryT('library.claims.exit')}
        </button>
      </div>

      {claims.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/50 px-6 py-10 text-center">
          <h3 className="font-serif text-body-lg font-semibold text-ink">
            {libraryT('library.claims.empty.title')}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-body-sm text-ink-mute">
            {libraryT('library.claims.empty.body')}
          </p>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
              <input
                type="search"
                value={claimsListQuery}
                onChange={(e) => { setClaimsListQuery(e.target.value) }}
                placeholder={libraryT('library.claims.searchPlaceholder')}
                aria-label={libraryT('library.claims.searchLabel')}
                className="w-full min-h-touch rounded-md border border-border bg-background py-2 pl-9 pr-3 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
              />
            </div>
            <select
              aria-label={libraryT('library.claims.verificationLabel')}
              value={claimsListStatus}
              onChange={(e) => { setClaimsListStatus(e.target.value as typeof claimsListStatus) }}
              className="min-h-touch rounded-md border border-border bg-background px-2.5 py-2 text-label-lg text-ink focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
            >
              <option value="all">{libraryT('library.claims.verificationAll')}</option>
              <option value="unverified">{claimsT('claims.unverified')}</option>
              <option value="verified">{claimsT('claims.verified')}</option>
              <option value="disputed">{claimsT('claims.disputed')}</option>
            </select>
            {claimsListEntityId && (
              <span className="flex min-h-touch items-center gap-1 rounded-md border border-saffron/40 bg-saffron-soft/40 px-2.5 text-label-lg font-medium text-saffron-deep">
                {libraryT('library.claims.ownerChip', ownerName ?? libraryT('library.claims.ownerMissing'))}
                <button
                  type="button"
                  onClick={() => { setClaimsListEntityId(null) }}
                  aria-label={libraryT('library.claims.ownerChipClear')}
                  className="flex min-h-touch min-w-touch items-center justify-center rounded text-saffron-deep transition-colors hover:bg-saffron-soft hover:text-ink focus-ring"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
          </div>

          <p role="status" aria-live="polite" className="sr-only">
            {libraryT('library.claims.visibleCount', String(rows.length))}
          </p>

          {rows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/50 px-6 py-10 text-center">
              <h3 className="font-serif text-body-lg font-semibold text-ink">
                {libraryT('library.claims.noMatches.title')}
              </h3>
              <p className="mx-auto mt-1 max-w-md text-body-sm text-ink-mute">
                {libraryT('library.claims.noMatches.body')}
              </p>
              <button
                type="button"
                onClick={clearClaimFilters}
                className="mt-4 flex min-h-touch items-center gap-1.5 rounded-md bg-primary px-4 text-body-sm font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring"
              >
                <X className="h-4 w-4" />
                {libraryT('library.claims.noMatches.action')}
              </button>
            </div>
          ) : (
            <ul className="space-y-2">
              {rows.map((claim) => (
                <ClaimListRow
                  key={claim.id}
                  claim={claim}
                  ownerName={entityNames.get(claim.entityId) ?? null}
                  ownerMissing={!entityNames.has(claim.entityId)}
                  onOpen={handleOpenClaim}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
