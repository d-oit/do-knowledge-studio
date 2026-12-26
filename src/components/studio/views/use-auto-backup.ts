'use client'

import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import {
  rebaselineForDestination,
  corpusSignature,
  loadAutoBackupSettings,
  saveAutoBackupSettings,
  writeLastBackupAt,
  type AutoBackupSettings,
} from '@/lib/studio/auto-backup'
import { useStudioStore } from '@/lib/studio/store'
import { getHydrationRefusal, subscribeToHydrationRefusal } from '@/lib/studio/hydration-guard'
import {
  getAtRestSessionStatus,
  isAtRestEncryptionEnabled,
  subscribeToAtRestSession,
  type AtRestSessionStatus,
} from '@/lib/studio/at-rest-session'
import {
  getCanonicalStorageStatus,
  whenCanonicalWriteSettles,
} from '@/lib/studio/canonical-storage'
import { defaultAutoBackupDeps, runAutoBackup, type AutoBackupOutcome } from '@/lib/backup/auto-backup-runner'
import {
  loadBackupDirectory,
  loadLastRunBackupDirectory,
  trySaveLastRunBackupDirectory,
  compareDirectoryIdentity,
  type DirectoryHandle,
} from '@/lib/backup/auto-backup-store'
import { logger } from '@/lib/logging/logger'
import { translate as t } from '@/lib/i18n/messages/auto-backup'

/** Delay before the first scheduled check so hydration and the corpus load finish. */
const AUTO_BACKUP_START_DELAY_MS = 5_000

/** Subsystem tag for auto-backup scheduling logs. */
const log = logger.child({ area: 'backup' })

/** Session statuses that allow a backup: encryption off, or unlocked. */
const isSessionReady = (status: AtRestSessionStatus): boolean =>
  status === 'off' || status === 'unlocked'

/**
 * Workspace readiness for a backup run (issue #1328, #1455, ADR 059 §4): the
 * store must have finished hydrating, hydration must not have been refused (a
 * refused workspace holds temporary seed data), an encrypted session must not
 * be locked or mid-migration, and canonical writes must not be in a failed
 * state — archiving under any of those states would write demo/seed data or
 * an unverified snapshot over a valid archive and rotate it away.
 */
export const isWorkspaceReadyForBackup = (): boolean =>
  useStudioStore.persist.hasHydrated() &&
  getHydrationRefusal() === null &&
  isSessionReady(getAtRestSessionStatus()) &&
  getCanonicalStorageStatus().mode !== 'write-failed'

/** Skips a scheduled outcome that must stay quiet (ADR 059 §7). */
const isIgnorableSkip = (reason: AutoBackupOutcome['reason']): boolean =>
  reason === 'off' ||
  reason === 'not-due' ||
  reason === 'unchanged' ||
  reason === 'empty-corpus' ||
  reason === 'no-directory' ||
  reason === 'not-ready' ||
  // Plaintext-not-approved is surfaced in the panel's acknowledgment UI, not
  // as a scheduled-run error toast (#1455 PR 5).
  reason === 'plaintext-not-approved'
// Note: 'verification-failed' is deliberately NOT ignorable — the user must
// know their backup did not verify (#1455).

/**
 * Runs the scheduled auto-backup (ADR 059 §4): once shortly after mount and
 * again whenever the tab is hidden, hydration completes, a refusal clears, or
 * the at-rest session unlocks. Every run is gated on workspace readiness
 * (issue #1328) before and after the async directory access, and the runner
 * re-checks readiness immediately before writing. Successes advance the
 * destination-specific settings and the shared last-backup timestamp only
 * when the run's destination still matches the connected folder (issue
 * #1331); failures toast once per session and leave `lastRunAt` untouched so
 * the next trigger retries.
 */
export function useAutoBackup(): void {
  const failureToastedRef = useRef(false)
  const cleanupToastedRef = useRef(false)

  useEffect(() => {
    let disposed = false
    let running = false
    // Bumped whenever workspace state changes, so an in-flight run that
    // spans the change (directory access is async) abandons its results.
    let generation = 0
    // Read through an opaque accessor: TypeScript carries the initial
    // `false`/`0` into the async continuation and flags the inlined re-checks
    // as always-false, while the subscriptions and cleanup below really do
    // reassign both.
    const isStaleRun = (startedGeneration: number): boolean =>
      disposed || generation !== startedGeneration

    const runOnce = async (): Promise<void> => {
      if (running || disposed) return
      const settings = loadAutoBackupSettings()
      if (settings.cadence === 'off') return
      if (!isWorkspaceReadyForBackup()) return
      running = true
      const startedGeneration = generation
      try {
        const handle = await loadBackupDirectory()
        // The workspace may have hydrated, refused, or locked while the
        // directory access was pending; a stale run must not publish.
        if (isStaleRun(startedGeneration) || !isWorkspaceReadyForBackup()) return
        if (handle === null) return

        // Load the handle the last successful run wrote into, for identity
        // comparison (#1455). A name match alone must never suppress a
        // backup — two distinct directories can share a display name.
        const previousHandle = await loadLastRunBackupDirectory()
        if (isStaleRun(startedGeneration)) return
        const identityMatches = await compareDirectoryIdentity(handle, previousHandle)

        // Drain the canonical write queue before snapshotting the corpus
        // (#1455). A backup taken mid-write could capture a state that never
        // reached IndexedDB, so the archive would not match what a reload
        // restores. After settling, re-check readiness: the drained write may
        // have flipped storage status (e.g. to write-failed).
        await whenCanonicalWriteSettles()
        if (isStaleRun(startedGeneration) || !isWorkspaceReadyForBackup()) return

        // Rebaseline when identity is confirmed different or cannot be
        // determined (null); only a confirmed-same handle keeps run state.
        const runSettings = rebaselineForDestination(
          settings,
          handle.name,
          null,
          identityMatches === null ? false : identityMatches,
        )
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
          savedSearches: state.savedSearches,
        }
        const outcome = await runAutoBackup(runSettings, corpus, handle, defaultAutoBackupDeps(), {
          isReady: isWorkspaceReadyForBackup,
          previousHandle,
          // When the workspace uses at-rest encryption, folder archives are
          // NOT encrypted — require explicit user acknowledgment (#1455 PR 5).
          requirePlaintextAck: isAtRestEncryptionEnabled(),
        })
        if (isStaleRun(startedGeneration)) return
        if (outcome.ran) {
          if (outcome.cleanupFailed === true && !cleanupToastedRef.current) {
            cleanupToastedRef.current = true
            toast.warning(t('autoBackup.cleanupFailed'))
          }
          // Late-completion guard: a run that finished against folder A must
          // not mark folder B as backed up (issue #1331, #1455). Identity is
          // compared via isSameEntry() when available; a name match alone is
          // insufficient since two directories can share a display name.
          const currentHandle: DirectoryHandle | null = await loadBackupDirectory()
          if (isStaleRun(startedGeneration)) return
          if (currentHandle === null) return
          const stillSame = await compareDirectoryIdentity(currentHandle, handle)
          if (stillSame === false) return
          // stillSame === null means identity cannot be confirmed; fall back
          // to the name check as a best-effort guard.
          if (stillSame === null && currentHandle.name !== outcome.destination) return
          // Record the handle this successful run wrote into (#1455).
          // Best-effort: a failure must not abort the settings save below.
          await trySaveLastRunBackupDirectory(handle)
          const now = new Date()
          const latest = loadAutoBackupSettings()
          const next: AutoBackupSettings = {
            ...latest,
            lastRunAt: now.toISOString(),
            lastSignature: outcome.signature ?? corpusSignature(corpus),
            lastRunDestination: outcome.destination ?? null,
          }
          if (!saveAutoBackupSettings(next)) {
            log.warn('Auto-backup run state could not be saved after a successful run')
          }
          writeLastBackupAt(now)
          return
        }
        const ignorable = isIgnorableSkip(outcome.reason)
        if (!ignorable && !failureToastedRef.current) {
          failureToastedRef.current = true
          toast.error(t('autoBackup.backupFailed'))
        }
      } finally {
        running = false
      }
    }

    const startTimer = window.setTimeout(() => {
      void runOnce()
    }, AUTO_BACKUP_START_DELAY_MS)
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') void runOnce()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    // Workspace state changes invalidate in-flight runs and, when readiness
    // is regained (hydration finished, refusal cleared by verified recovery,
    // session unlocked), trigger a due check (issue #1328).
    const unsubscribeHydration = useStudioStore.persist.onFinishHydration(() => {
      generation += 1
      void runOnce()
    })
    const unsubscribeRefusal = subscribeToHydrationRefusal(() => {
      generation += 1
      if (getHydrationRefusal() === null) void runOnce()
    })
    const unsubscribeSession = subscribeToAtRestSession(() => {
      generation += 1
      if (isSessionReady(getAtRestSessionStatus())) void runOnce()
    })
    return () => {
      disposed = true
      window.clearTimeout(startTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      unsubscribeHydration()
      unsubscribeRefusal()
      unsubscribeSession()
    }
  }, [])
}
