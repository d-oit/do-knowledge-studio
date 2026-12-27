"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, Lock } from "lucide-react"
import {
  getWriterLeaseStatus,
  subscribeToWriterLeaseStatus,
  type WriterLeaseStatus,
} from "@/lib/studio/writer-lease-session"
import { translate as t } from "@/lib/i18n/messages/storage-status"

/**
 * Banner surfacing the cross-tab writer lease state (#1453 PR 4).
 *
 * Shows when this tab cannot safely write to an encrypted workspace:
 * - 'denied': another tab holds the writer lease — this tab is read-only.
 * - 'degraded': Web Locks unavailable — cross-tab safety is not guaranteed.
 *
 * Hidden when the lease is 'held', 'acquiring', or 'not-required' (encryption
 * off). The write path itself enforces the gate (Plan 283); this banner makes
 * the read-only state visible so the user understands why edits do not save.
 */
export function WriterLeaseBanner() {
  const [status, setStatus] = useState<WriterLeaseStatus>(() => getWriterLeaseStatus())

  useEffect(() => {
    // Sync in case the status changed between render and effect.
    setStatus(getWriterLeaseStatus())
    return subscribeToWriterLeaseStatus(() => {
      setStatus(getWriterLeaseStatus())
    })
  }, [])

  if (status !== "denied" && status !== "degraded") return null

  const isDenied = status === "denied"
  return (
    <div
      // PR Lens review: role="alert" has implicit aria-live="assertive".
      // An explicit aria-live="polite" would override it, downgrading the
      // urgency of a data-loss warning. Only set aria-live for the status role.
      role={isDenied ? "alert" : "status"}
      aria-live={isDenied ? undefined : "polite"}
      className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-center gap-2 bg-clay px-4 py-2 text-sm text-white"
    >
      {isDenied ? (
        <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span>{isDenied ? t("writerLease.readOnlyBanner") : t("writerLease.degradedBanner")}</span>
    </div>
  )
}
