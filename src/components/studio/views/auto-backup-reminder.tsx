'use client'

import { useCallback, useEffect, useState } from 'react'
import { BellRing, X } from 'lucide-react'
import { toast } from 'sonner'
import packageJson from '../../../../package.json'
import { buildBackupArchive } from '@/lib/backup/archive'
import { downloadBlob, todayStamp } from './export-types'
import {
  readLastBackupAt,
  readProfileSince,
  writeLastBackupAt,
} from '@/lib/studio/auto-backup'
import { useStudioStore } from '@/lib/studio/store'
import { logger } from '@/lib/logging/logger'
import { isAutoBackupSupported } from './auto-backup-panel'
import { loadBackupDirectory, queryBackupPermission } from '@/lib/backup/auto-backup-store'
import { ONBOARDING_COMPLETED_KEY } from '@/lib/onboarding/tour'
import { translate as t } from '@/lib/i18n/messages/auto-backup'

/** Days without any successful backup before the reminder appears (ADR 059 §6). */
export const AUTO_BACKUP_REMINDER_DAYS = 7

/** Remind when the newest backup is older than this. */
const REMINDER_AFTER_MS = AUTO_BACKUP_REMINDER_DAYS * 24 * 60 * 60 * 1000

/** Subsystem tag for reminder logs. */
const log = logger.child({ area: 'backup' })

/**
 * Fallback reminder for browsers or profiles without a connected backup folder
 * (ADR 059 §6): a dismissible banner offering a one-click verified download.
 * A fresh profile with an empty corpus stays quiet; an established profile that
 * has never backed up is reminded after its first week.
 */
export const AutoBackupReminder = () => {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    let cancelled = false
    const decide = async (): Promise<void> => {
      try {
        if (isAutoBackupSupported()) {
          const handle = await loadBackupDirectory()
          if (handle !== null && (await queryBackupPermission(handle)) === 'granted') return
        }
        // Partial store shapes (tests, early hydration) carry no corpus yet.
        const entities = useStudioStore.getState().entities ?? []
        // Fresh profiles stay quiet: the tour is still pending.
        if (
          entities.length === 0 ||
          (typeof localStorage !== 'undefined' && localStorage.getItem(ONBOARDING_COMPLETED_KEY) === null)
        ) {
          return
        }
        const last = readLastBackupAt()
        if (last !== null && Date.now() - Date.parse(last) < REMINDER_AFTER_MS) return
        // "N days without a backup" (issue #1136) starts at the profile's
        // first reminder check, so a never-backed-up profile stays quiet for
        // its first week instead of being nagged in session one.
        const since = readProfileSince()
        if (since === null || Date.now() - Date.parse(since) < REMINDER_AFTER_MS) return
        if (!cancelled) setVisible(true)
      } catch (error) {
        // The reminder is advisory; never let it break the shell.
        log.warn('Auto-backup reminder could not evaluate staleness', { error })
      }
    }
    void decide()
    return () => {
      cancelled = true
    }
  }, [])

  const download = useCallback(async () => {
    try {
      const state = useStudioStore.getState()
      const raw = await buildBackupArchive(
        {
          entities: state.entities,
          claims: state.claims,
          graph: state.graph,
          mindMap: state.mindMap,
          links: state.links,
          tags: state.tags,
          graphViews: state.graphViews,
          customEntityTypes: state.customEntityTypes,
          appVersion: packageJson.version,
        },
        undefined,
      )
      downloadBlob(
        `do-knowledge-studio-backup-${todayStamp()}.dksb`,
        new Blob([raw], { type: 'application/json' }),
      )
      writeLastBackupAt()
      setVisible(false)
      toast.success(t('autoBackup.reminderDone'))
    } catch (error) {
      toast.error(t('autoBackup.backupFailed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [])

  if (!visible) return null
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 p-3 text-label-lg text-ink-mute"
    >
      <BellRing className="h-4 w-4 shrink-0 text-saffron-deep" aria-hidden="true" />
      <p className="min-w-0 flex-1">{t('autoBackup.reminderBody')}</p>
      <button
        type="button"
        onClick={() => {
          void download()
        }}
        className="flex min-h-touch items-center rounded-md border border-border bg-background px-3 py-2 font-medium text-ink-soft transition-colors hover:border-saffron/40 focus-ring"
      >
        {t('autoBackup.reminderDownload')}
      </button>
      <button
        type="button"
        aria-label={t('autoBackup.reminderDismiss')}
        onClick={() => {
          setVisible(false)
        }}
        className="flex min-h-touch min-w-touch items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-muted hover:text-ink focus-ring"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
