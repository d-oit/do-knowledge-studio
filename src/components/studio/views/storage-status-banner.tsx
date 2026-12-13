'use client'

import { useCallback, useEffect, useState } from 'react'
import { CloudOff } from 'lucide-react'
import { toast } from 'sonner'
import { useStudioStore } from '@/lib/studio/store'
import {
  getCanonicalStorageStatus,
  retryCanonicalPersist,
  subscribeToCanonicalStorageStatus,
} from '@/lib/studio/canonical-storage'
import { translate as t } from '@/lib/i18n/messages/storage-status'
import { cn } from '@/lib/utils'

/** Persistent banner shown while canonical writes are failing (#1326). */
export const StorageStatusBanner = () => {
  const [writeFailed, setWriteFailed] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const setView = useStudioStore((s) => s.setView)

  const refresh = useCallback(() => {
    const status = getCanonicalStorageStatus()
    setWriteFailed(status.mode === 'write-failed')
    setReason(status.reason)
  }, [])

  // Status is initialized in an effect so SSR and the first client pass render
  // identical markup, then the subscription keeps the banner exactly in sync
  // with the adapter: it disappears only when a verified write moves the mode
  // off `write-failed` (#1326).
  useEffect(() => {
    refresh()
    return subscribeToCanonicalStorageStatus(refresh)
  }, [refresh])

  const handleRetry = useCallback(async () => {
    setRetrying(true)
    try {
      const result = await retryCanonicalPersist()
      if (!result.ok) {
        // The banner stays: the subscription only clears it once a write
        // actually verifies.
        toast.error(t('storage.writeFailed.retryFailed'))
      } else {
        toast.success(t('storage.writeFailed.retrySucceeded'))
      }
    } finally {
      setRetrying(false)
    }
  }, [])

  if (!writeFailed) return null

  return (
    <section
      role="alert"
      aria-labelledby="storage-write-failed-title"
      data-testid="storage-write-failed-banner"
      className={cn(
        'mb-6 rounded-lg border border-saffron/30 bg-saffron-soft/40 p-4',
        'flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between',
      )}
    >
      <div className="flex gap-3">
        <CloudOff aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-saffron-deep" />
        <div>
          <h2 id="storage-write-failed-title" className="font-serif text-body-lg font-semibold text-ink">
            {t('storage.writeFailed.title')}
          </h2>
          <p className="mt-1 text-caption text-ink-mute">{t('storage.writeFailed.body')}</p>
          {reason !== null && (
            <p className="mt-1 text-caption text-ink-mute">{t('storage.writeFailed.reason', reason)}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { void handleRetry() }}
          disabled={retrying}
          aria-busy={retrying}
          className="flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-1.5 text-label font-medium text-saffron-deep transition-colors hover:bg-saffron-soft focus-ring"
        >
          {retrying ? t('storage.writeFailed.retrying') : t('storage.writeFailed.retry')}
        </button>
        <button
          type="button"
          onClick={() => { setView('export') }}
          className="flex min-h-[44px] items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-label font-medium text-ink-soft transition-colors hover:bg-muted focus-ring"
        >
          {t('storage.writeFailed.export')}
        </button>
      </div>
    </section>
  )
}
