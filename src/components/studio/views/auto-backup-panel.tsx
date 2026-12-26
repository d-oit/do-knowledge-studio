'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { FolderOpen, FolderSync, HardDriveDownload, Unlink } from 'lucide-react'
import { toast } from 'sonner'
import {
  corpusSignature,
  loadAutoBackupSettings,
  rebaselineForDestination,
  saveAutoBackupSettings,
  SUGGESTED_AUTO_BACKUP_CADENCE,
  writeLastBackupAt,
  type AutoBackupSettings,
  type BackupCadence,
} from '@/lib/studio/auto-backup'
import { useStudioStore } from '@/lib/studio/store'
import { whenCanonicalWriteSettles } from '@/lib/studio/canonical-storage'
import {
  defaultAutoBackupDeps,
  runAutoBackup,
} from '@/lib/backup/auto-backup-runner'
import {
  clearBackupDirectory,
  clearLastRunBackupDirectory,
  loadBackupDirectory,
  loadLastRunBackupDirectory,
  trySaveLastRunBackupDirectory,
  compareDirectoryIdentity,
  queryBackupPermission,
  requestBackupPermission,
  saveBackupDirectory,
  type DirectoryHandle,
} from '@/lib/backup/auto-backup-store'
import { isWorkspaceReadyForBackup } from './use-auto-backup'
import { AutoBackupConfidentialityNotice } from './auto-backup-confidentiality-notice'
import { isAtRestEncryptionEnabled } from '@/lib/studio/at-rest-session'
import { translate as t } from '@/lib/i18n/messages/auto-backup'
import { cn } from '@/lib/utils'

/** Typed accessor for the File System Access picker (not in TS lib.dom). */
type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandle>
}

/** True when this browser offers the folder picker at all. */
export const isAutoBackupSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof (window as PickerWindow).showDirectoryPicker === 'function'

/** Connection state shown by the panel. */
type FolderState =
  | { kind: 'unsupported' }
  | { kind: 'none' }
  | { kind: 'connected'; name: string }
  | { kind: 'needs-reconnect'; name: string }

/** Label styling shared with the encryption panel. */
const LABEL_CLASS = 'text-label-lg font-medium text-ink-soft'
const CONTROL_CLASS =
  'mt-1 rounded-md border border-border bg-background px-3 py-2 text-label-lg text-ink focus-ring'

/** Shared action-button styling for the panel's folder and run controls. */
const ACTION_BUTTON_CLASS =
  'flex min-h-touch items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 focus-ring disabled:cursor-not-allowed disabled:opacity-60'

/** Inline save-failure warning styling (issue #1334). */
const SAVE_WARNING_CLASS = 'mt-2 text-caption text-clay dark:text-rose-300'

/**
 * Settings section for automatic rotating backups (ADR 059, issue #1136).
 *
 * Folder choice persists a FileSystemDirectoryHandle in IndexedDB; permission
 * re-request is an explicit button because browsers require a user gesture.
 * Schedule state is destination-specific (issue #1331): choosing a folder the
 * schedule never ran against re-baselines it, and a manual run always shows a
 * visible outcome.
 */
export const AutoBackupPanel = () => {
  const [settings, setSettings] = useState<AutoBackupSettings>(loadAutoBackupSettings())
  const [folder, setFolder] = useState<FolderState>({ kind: 'none' })
  const [busy, setBusy] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const supported = isAutoBackupSupported()
  // Drives the plaintext acknowledgment gate (#1455 PR 5).
  const atRestEnabled = isAtRestEncryptionEnabled()
  // Live flag for the async folder probe: a mutable ref survives closure
  // re-entry without being narrowed away by control-flow analysis.
  const probeAliveRef = useRef(false)
  // Mirror of the settings state so async callbacks merge patches without
  // racing a pending React commit.
  const settingsRef = useRef(settings)

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  /**
   * Applies a settings change and surfaces a persist failure inline and as a
   * toast — including when disabling (issue #1334).
   */
  const applySettings = useCallback((next: AutoBackupSettings) => {
    settingsRef.current = next
    setSettings(next)
    const saved = saveAutoBackupSettings(next)
    setSaveFailed(!saved)
    if (!saved) toast.warning(t('autoBackup.settingsSaveFailed'))
  }, [])

  const updateSettings = useCallback(
    (patch: Partial<AutoBackupSettings>) => {
      applySettings({ ...settingsRef.current, ...patch })
    },
    [applySettings],
  )

  useEffect(() => {
    if (!supported) {
      setFolder({ kind: 'unsupported' })
      return
    }
    probeAliveRef.current = true
    // Opaque read: TS 5.4 carries the `current = true` narrowing into this
    // closure, which would make a direct `!ref.current` check look dead.
    const isProbeAlive = (): boolean => probeAliveRef.current
    void loadBackupDirectory().then(async (handle) => {
      if (!isProbeAlive() || handle === null) return
      const permission = await queryBackupPermission(handle)
      if (!isProbeAlive()) return
      setFolder(
        permission === 'granted'
          ? { kind: 'connected', name: handle.name }
          : { kind: 'needs-reconnect', name: handle.name },
      )
    })
    return () => {
      probeAliveRef.current = false
    }
  }, [supported])

  const chooseFolder = useCallback(async () => {
    const picker = (window as PickerWindow).showDirectoryPicker
    if (picker === undefined) return
    try {
      const handle = await picker({ mode: 'readwrite' })
      await saveBackupDirectory(handle)
      // A cancelled picker keeps prior settings; a chosen folder the schedule
      // never ran against re-baselines its run state (issue #1331, #1455).
      // Identity is compared via isSameEntry() when available — a name match
      // alone must not suppress re-baselining since two directories can
      // share a display name.
      const previousHandle = await loadLastRunBackupDirectory()
      const identityMatches = await compareDirectoryIdentity(handle, previousHandle)
      applySettings(
        rebaselineForDestination(
          loadAutoBackupSettings(),
          handle.name,
          null,
          identityMatches === null ? false : identityMatches,
        ),
      )
      setFolder({ kind: 'connected', name: handle.name })
    } catch (error) {
      // AbortError is the user cancelling the picker; anything else is real.
      if (error instanceof DOMException && error.name === 'AbortError') return
      toast.error(t('autoBackup.backupFailed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [applySettings])

  const reconnect = useCallback(async () => {
    const handle = await loadBackupDirectory()
    if (handle === null) return
    const permission = await requestBackupPermission(handle)
    setFolder(permission === 'granted' ? { kind: 'connected', name: handle.name } : { kind: 'needs-reconnect', name: handle.name })
  }, [])

  const disconnect = useCallback(async () => {
    await clearBackupDirectory()
    await clearLastRunBackupDirectory()
    setFolder({ kind: 'none' })
  }, [])

  const backupNow = useCallback(async () => {
    setBusy(true)
    try {
      const handle = await loadBackupDirectory()
      if (handle === null) {
        toast.info(t('autoBackup.noFolderForManual'))
        return
      }
      // Load the last-run handle for identity comparison (#1455).
      const previousHandle = await loadLastRunBackupDirectory()
      const identityMatches = await compareDirectoryIdentity(handle, previousHandle)
      // Drain the canonical write queue before snapshotting the corpus
      // (#1455). A manual backup taken mid-write could archive a state that
      // never reached IndexedDB — mirroring the scheduled runOnce gate.
      await whenCanonicalWriteSettles()
      if (!isWorkspaceReadyForBackup()) {
        toast.error(t('autoBackup.backupFailed'))
        return
      }
      const runSettings = rebaselineForDestination(
        loadAutoBackupSettings(),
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
        ignoreSchedule: true,
        ignoreUnchanged: true,
        isReady: isWorkspaceReadyForBackup,
        previousHandle,
        // At-rest encryption on → folder archives are NOT encrypted; require
        // explicit acknowledgment (#1455 PR 5).
        requirePlaintextAck: atRestEnabled,
      })
      if (outcome.ran) {
        // Late-completion guard: never mark a folder that is no longer
        // connected as backed up (issue #1331, #1455). Identity comparison
        // via isSameEntry() when available; name alone is insufficient.
        const currentHandle = await loadBackupDirectory()
        if (currentHandle === null) {
          toast.info(t('autoBackup.destinationChangedDuringRun'))
          return
        }
        const stillSame = await compareDirectoryIdentity(currentHandle, handle)
        if (stillSame === false) {
          toast.info(t('autoBackup.destinationChangedDuringRun'))
          return
        }
        if (stillSame === null && currentHandle.name !== outcome.destination) {
          toast.info(t('autoBackup.destinationChangedDuringRun'))
          return
        }
        // Record the handle this successful run wrote into (#1455).
        // Best-effort: a failure must not abort the settings save below.
        await trySaveLastRunBackupDirectory(handle)
        const now = new Date()
        applySettings({
          ...loadAutoBackupSettings(),
          lastRunAt: now.toISOString(),
          lastSignature: outcome.signature ?? corpusSignature(corpus),
          lastRunDestination: outcome.destination ?? null,
        })
        writeLastBackupAt(now)
        toast.success(t('autoBackup.backupDone', outcome.fileName ?? ''))
        if (outcome.cleanupFailed === true) toast.warning(t('autoBackup.cleanupFailed'))
        return
      }
      // Every manual run gets a visible outcome (issue #1331): success,
      // skip-with-reason, or failure — never a silent no-op.
      switch (outcome.reason) {
        case 'no-directory':
          toast.info(t('autoBackup.noFolderForManual'))
          break
        case 'no-permission':
          toast.info(t('autoBackup.needsReconnectManual'))
          break
        case 'empty-corpus':
          toast.info(t('autoBackup.emptyCorpusManual'))
          break
        case 'unchanged':
          toast.info(t('autoBackup.unchangedManual'))
          break
        case 'not-ready':
          toast.info(t('autoBackup.notReadyManual'))
          break
        case 'plaintext-not-approved':
          toast.info(t('autoBackup.plaintextNotApprovedManual'))
          break
        default:
          toast.error(t('autoBackup.backupFailed'))
      }
    } finally {
      setBusy(false)
    }
  }, [applySettings, atRestEnabled])

  const openEncryptedExport = useCallback(() => {
    useStudioStore.getState().setView('export')
  }, [])

  const cadenceLabel = (cadence: BackupCadence): string =>
    cadence === 'off'
      ? t('autoBackup.cadenceOff')
      : cadence === 'daily'
        ? t('autoBackup.cadenceDaily')
        : t('autoBackup.cadenceWeekly')

  return (
    <section
      aria-labelledby="auto-backup-heading"
      className="rounded-lg border border-border bg-card p-5"
    >
      <div className="mb-3 flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-saffron-soft text-saffron-deep">
          <FolderSync className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 id="auto-backup-heading" className="font-serif text-body-lg font-semibold text-ink">
            {t('autoBackup.title')}
          </h2>
          <p className="text-label-lg text-ink-mute">{t('autoBackup.description')}</p>
        </div>
      </div>

      {saveFailed ? (
        <p role="alert" className={SAVE_WARNING_CLASS}>
          {t('autoBackup.settingsSaveFailed')}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="auto-backup-cadence" className={LABEL_CLASS}>
            {t('autoBackup.cadence')}
          </label>
          <select
            id="auto-backup-cadence"
            value={settings.cadence}
            onChange={(event) => {
              updateSettings({ cadence: event.target.value as BackupCadence })
            }}
            className={cn(CONTROL_CLASS, 'w-full')}
          >
            {(['off', 'daily', 'weekly'] as const).map((cadence) => (
              <option key={cadence} value={cadence}>
                {cadenceLabel(cadence)}
              </option>
            ))}
          </select>
          {settings.cadence === 'off' ? (
            <p className="mt-1 text-caption text-ink-faint">
              {t('autoBackup.cadenceSuggested', cadenceLabel(SUGGESTED_AUTO_BACKUP_CADENCE))}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="auto-backup-keep-last" className={LABEL_CLASS}>
            {t('autoBackup.keepLast')}
          </label>
          <input
            id="auto-backup-keep-last"
            type="number"
            min={1}
            max={30}
            value={settings.keepLast}
            onChange={(event) => {
              const keepLast = Number(event.target.value)
              if (Number.isInteger(keepLast) && keepLast >= 1 && keepLast <= 30) {
                updateSettings({ keepLast })
              }
            }}
            className={cn(CONTROL_CLASS, 'w-full')}
          />
          <p className="mt-1 text-caption text-ink-faint">{t('autoBackup.keepLastHelp')}</p>
        </div>
      </div>

      <div className="mt-4">
        <p className={LABEL_CLASS}>{t('autoBackup.folder')}</p>
        <p className="mt-1 text-label-lg text-ink-mute">
          {folder.kind === 'unsupported'
            ? t('autoBackup.unavailable')
            : folder.kind === 'connected'
              ? t('autoBackup.folderConnected', folder.name)
              : folder.kind === 'needs-reconnect'
                ? t('autoBackup.needsReconnect')
                : t('autoBackup.folderNone')}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {folder.kind === 'needs-reconnect' ? (
            <button
              type="button"
              onClick={() => {
                void reconnect()
              }}
              className={ACTION_BUTTON_CLASS}
            >
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              {t('autoBackup.reconnect')}
            </button>
          ) : null}
          {folder.kind === 'none' || folder.kind === 'unsupported' ? (
            <button
              type="button"
              disabled={!supported}
              onClick={() => {
                void chooseFolder()
              }}
              className={ACTION_BUTTON_CLASS}
            >
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              {t('autoBackup.chooseFolder')}
            </button>
          ) : null}
          {folder.kind === 'connected' || folder.kind === 'needs-reconnect' ? (
            <button
              type="button"
              onClick={() => {
                void disconnect()
              }}
              className={ACTION_BUTTON_CLASS}
            >
              <Unlink className="h-4 w-4" aria-hidden="true" />
              {t('autoBackup.disconnect')}
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy || folder.kind === 'unsupported' || (atRestEnabled && !settings.plaintextAcknowledged)}
            onClick={() => {
              void backupNow()
            }}
            className={ACTION_BUTTON_CLASS}
          >
            <HardDriveDownload className="h-4 w-4" aria-hidden="true" />
            {busy ? t('autoBackup.backingUp') : t('autoBackup.backupNow')}
          </button>
        </div>
      </div>

      <AutoBackupConfidentialityNotice
        atRestEnabled={atRestEnabled}
        acknowledged={settings.plaintextAcknowledged === true}
        onAcknowledge={() => {
          updateSettings({ plaintextAcknowledged: true })
        }}
        onOpenEncryptedExport={openEncryptedExport}
      />

      <p className="mt-3 text-caption text-ink-faint">
        {t('autoBackup.lastRun')}:{' '}
        {settings.lastRunAt ?? t('autoBackup.never')}
      </p>
    </section>
  )
}
