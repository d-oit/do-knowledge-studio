import { useEffect, useRef, useState } from 'react'
import { useStudioStore } from '@/lib/studio/store'
import type { Claim } from '@/lib/studio/types'

/** How long the highlighted reveal stays visible after a focus handoff (#1343). */
const REVEAL_HIGHLIGHT_MS = 2000

/**
 * Consumes the one-shot claim focus handoff (#1343, the #1340 pattern) and
 * reveals the targeted row inside the editor's claims panel.
 *
 * When the target claim sits on THIS note it is revealed and focused once,
 * then cleared so no later mount double-focuses. A target that exists on
 * another note is left for that note's panel; a target that exists nowhere is
 * dead and gets cleared. Also exposes the Back-to-claims-list affordance,
 * visible only while the library's claims-list session is active.
 */
export const useClaimFocusReveal = (claims: Claim[]) => {
  const pendingClaimTarget = useStudioStore((state) => state.pendingClaimTarget)
  const clearPendingClaimTarget = useStudioStore((state) => state.clearPendingClaimTarget)
  const libraryClaimsMode = useStudioStore((state) => state.libraryClaimsMode)
  const returnToClaimsList = useStudioStore((state) => state.returnToClaimsList)
  const allClaims = useStudioStore((state) => state.claims)

  const claimListRef = useRef<HTMLUListElement>(null)
  const [revealedClaimId, setRevealedClaimId] = useState<string | null>(null)

  useEffect(() => {
    if (!pendingClaimTarget) return
    if (claims.some((claim) => claim.id === pendingClaimTarget)) {
      setRevealedClaimId(pendingClaimTarget)
      clearPendingClaimTarget()
    } else if (!allClaims?.some((claim) => claim.id === pendingClaimTarget)) {
      clearPendingClaimTarget()
    }
  }, [pendingClaimTarget, claims, allClaims, clearPendingClaimTarget])

  // Reveal: scroll the targeted row into view, move focus to it for keyboard
  // and screen-reader users, and hold a visible highlight briefly. jsdom has
  // no layout, so the scroll/focus calls are guarded.
  useEffect(() => {
    if (!revealedClaimId) return
    const row = claimListRef.current?.querySelector(
      `[data-claim-id="${CSS.escape(revealedClaimId)}"]`,
    )
    if (row instanceof HTMLElement) {
      if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center', behavior: 'instant' })
      row.focus({ preventScroll: true })
    }
    const timer = setTimeout(() => { setRevealedClaimId(null) }, REVEAL_HIGHLIGHT_MS)
    return () => { clearTimeout(timer) }
  }, [revealedClaimId])

  return {
    claimListRef,
    revealedClaimId,
    showBackToList: Boolean(libraryClaimsMode),
    backToList: returnToClaimsList,
  }
}
