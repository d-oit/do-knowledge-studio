'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import { buildReviewQueue, type ClaimReviewOutcome } from '@/lib/studio/claim-review'
import { translate as claimsT } from '@/lib/i18n/messages/claims'
import { VerificationBadge } from './editor-claims-panel'

/** Rows shown before the queue is expanded. */
const PREVIEW_LIMIT = 3

/** One due claim with its review actions. */
const ReviewRow = ({
  statement,
  verification,
  entityName,
  onOpenClaim,
  onReview,
}: {
  statement: string
  verification: Parameters<typeof VerificationBadge>[0]['status']
  entityName: string
  onOpenClaim: () => void
  onReview: (outcome: ClaimReviewOutcome) => void
}) => (
  <li className="border-t border-border px-4 py-3 first:border-t-0">
    <p className="font-serif text-body-sm italic leading-relaxed text-ink">&ldquo;{statement}&rdquo;</p>
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
      <VerificationBadge status={verification} />
      <button
        onClick={onOpenClaim}
        className="min-h-touch text-caption font-medium text-saffron-deep underline-offset-2 hover:underline focus-ring"
      >
        {entityName}
      </button>
      <span className="flex-1" />
      <button
        onClick={() => { onReview('verified') }}
        className="flex min-h-touch items-center gap-1 rounded-md border border-border px-3 text-caption font-semibold text-ink-soft transition-colors hover:border-saffron/50 hover:text-ink focus-ring"
      >
        <Check className="h-3.5 w-3.5" />
        {claimsT('claims.review.verify')}
      </button>
      <button
        onClick={() => { onReview('disputed') }}
        className="flex min-h-touch items-center gap-1 rounded-md border border-border px-3 text-caption font-semibold text-ink-soft transition-colors hover:border-amber-500/60 hover:text-ink focus-ring"
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        {claimsT('claims.review.dispute')}
      </button>
    </div>
  </li>
)

/**
 * Claims whose next review is due. Renders nothing when the queue is empty, so
 * the dashboard only grows a section when it has something to act on.
 */
export const ClaimReviewPanel = () => {
  const claims = useStudioStore((s) => s.claims)
  const entities = useStudioStore((s) => s.entities)
  const recordClaimReview = useStudioStore((s) => s.recordClaimReview)
  const openClaimsList = useStudioStore((s) => s.openClaimsList)
  const [expanded, setExpanded] = useState(false)

  const due = useMemo(() => buildReviewQueue(claims), [claims])
  const entityNames = useMemo(
    () => new Map(entities.map((entity) => [entity.id, entity.name])),
    [entities],
  )

  if (due.length === 0) return null
  const visible = expanded ? due : due.slice(0, PREVIEW_LIMIT)
  const remaining = due.length - visible.length

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-serif text-lg font-semibold text-ink">
          <ShieldCheck className="h-4 w-4 text-saffron" />
          {claimsT('claims.review.title')}
          <span
            aria-live="polite"
            className="rounded-full bg-saffron-soft px-2 py-0.5 font-mono text-caption text-saffron-deep"
          >
            {claimsT('claims.review.due', String(due.length))}
          </span>
        </h2>
        {due.length > PREVIEW_LIMIT && (
          <button
            onClick={() => { setExpanded(!expanded) }}
            className="flex min-h-touch items-center gap-1 text-label-lg font-medium text-saffron-deep transition-colors hover:text-saffron focus-ring"
          >
            {expanded ? claimsT('claims.review.showFewer') : claimsT('claims.review.showAll', String(due.length))}
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
      </div>
      <ul className="overflow-hidden rounded-lg border border-border bg-card">
        {visible.map(({ claim }) => (
          <ReviewRow
            key={claim.id}
            statement={claim.statement}
            verification={claim.verification}
            entityName={entityNames.get(claim.entityId) ?? claimsT('claims.review.unknownEntity')}
            // Hand off the exact claim (#1343): the claims list opens on it
            // and lands on the claim inside its owning note.
            onOpenClaim={() => { openClaimsList({ claimId: claim.id }) }}
            onReview={(outcome) => { recordClaimReview(claim.id, outcome) }}
          />
        ))}
      </ul>
      {remaining > 0 && (
        <p className="mt-2 text-caption text-ink-faint">
          {claimsT('claims.review.moreDue', String(remaining))}
        </p>
      )}
    </section>
  )
}
