'use client'

import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import {
  corpusSignature,
  loadAutoBackupSettings,
  saveAutoBackupSettings,
  writeLastBackupAt,
} from '@/lib/studio/auto-backup'
import { useStudioStore } from '@/lib/studio/store'
import { defaultAutoBackupDeps, runAutoBackup } from '@/lib/backup/auto-backup-runner'
import { loadBackupDirectory } from '@/lib/backup/auto-backup-store'
import { translate as t } from '@/lib/i18n/messages/auto-backup'

/** Delay before the first scheduled check so hydration and the corpus load finish. */
const AUTO_BACKUP_START_DELAY_MS = 5_000

/**
 * Runs the scheduled auto-backup (ADR 059 §4): once shortly after mount and
 * again whenever the tab is hidden. Successes advance the settings and the
 * shared last-backup timestamp; failures toast once per session and leave
 * `lastRunAt` untouched so the next trigger retries.
 */
export function useAutoBackup(): void {
  const failureToastedRef = useRef(false)

  useEffect(() => {
    let disposed = false

    const runOnce = async (): Promise<void> => {
      const settings = loadAutoBackupSettings()
      if (settings.cadence === 'off') return
      const state = useStudioStore.getState()
      const corpus = {
        entities: state.entities,
        claims: state.claims,
        graph: state.graph,
        mindMap: state.mindMap,
        links: state.links,
        tags: state.tags,
        graphViews: state.graphViews,
        customEntityTypes: state.customEntityTypes,
      }
      const handle = await loadBackupDirectory()
      const outcome = await runAutoBackup(settings, corpus, handle, defaultAutoBackupDeps())
      if (disposed) return
      if (outcome.ran) {
        const now = new Date()
        saveAutoBackupSettings({
          ...settings,
          lastRunAt: now.toISOString(),
          lastSignature: corpusSignature(corpus),
        })
        writeLastBackupAt(now)
        return
      }
      const ignorable =
        outcome.reason === 'not-due' ||
        outcome.reason === 'unchanged' ||
        outcome.reason === 'empty-corpus' ||
        outcome.reason === 'no-directory' ||
        outcome.reason === 'off'
      if (!ignorable && !failureToastedRef.current) {
        failureToastedRef.current = true
        toast.error(t('autoBackup.backupFailed'))
      }
    }

    const startTimer = window.setTimeout(() => {
      void runOnce()
    }, AUTO_BACKUP_START_DELAY_MS)
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') void runOnce()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      disposed = true
      window.clearTimeout(startTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])
}
