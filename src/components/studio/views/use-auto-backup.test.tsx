import '@/test/fake-idb'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { useAutoBackup } from './use-auto-backup'
import { useStudioStore } from '@/lib/studio/store'
import {
  getHydrationRefusal,
  recordHydrationRefusal,
  clearHydrationRefusalForVerifiedRecovery,
} from '@/lib/studio/hydration-guard'
import { getAtRestSessionStatus, lockAtRestSession } from '@/lib/studio/at-rest-session'
import {
  enableWorkspaceEncryption,
  lockWorkspace,
  unlockWorkspace,
} from '@/lib/studio/at-rest-workspace'
import { resetCanonicalStorageForTests } from '@/lib/studio/canonical-storage'
import {
  loadAutoBackupSettings,
  AUTO_BACKUP_SETTINGS_KEY,
  DEFAULT_AUTO_BACKUP_SETTINGS,
  isManagedArchiveName,
} from '@/lib/studio/auto-backup'
import {
  saveBackupDirectory,
  clearBackupDirectory,
  type DirectoryHandle,
} from '@/lib/backup/auto-backup-store'
import type { Entity } from '@/lib/studio/types'

const PASSPHRASE = 'correct horse battery staple'

/** Restored record the unlock flow must bring back and archive (issue #1328). */
const RESTORED_ENTITY: Entity = {
  id: 'entity-restored',
  name: 'Restored entity',
  type: 'note',
  description: 'Recorded before the workspace locked.',
  content: '# Restored entity\nBody paragraph.',
  tags: ['benchmark'],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  links: [],
}

/** Mutable fixtures read by the module mocks below. */
const fixtures = vi.hoisted(() => ({
  written: [] as string[],
  removed: [] as string[],
  archiveInputs: [] as unknown[],
  failWrite: false,
  loadOverride: null as null | (() => Promise<unknown>),
}))

vi.mock('sonner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('sonner')>()
  return {
    ...actual,
    toast: {
      ...actual.toast,
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
    },
  }
})

vi.mock('@/lib/backup/auto-backup-runner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/backup/auto-backup-runner')>()
  const { isBackupDue } = await import('@/lib/studio/auto-backup')
  const makeTestDeps = () => ({
    now: () => new Date('2026-12-13T12:00:00Z'),
    isDue: isBackupDue,
    buildArchive: async (corpus: unknown) => {
      fixtures.archiveInputs.push(corpus)
      return JSON.stringify({ format: 'do-knowledge-studio-backup' })
    },
    listArchives: async () =>
      [...fixtures.written].filter(isManagedArchiveName).sort().reverse(),
    writeArchive: async (_dir: unknown, name: string) => {
      if (fixtures.failWrite) throw new Error('disk full')
      fixtures.written.push(name)
    },
    // Read-back returns the same raw content the build produced (#1455).
    readArchive: async () => JSON.stringify({ format: 'do-knowledge-studio-backup' }),
    // Default mock: verification passes. Tests override to simulate failure.
    verifyArchive: async () => ({ ok: true }),
    removeArchive: async (_dir: unknown, name: string) => void fixtures.removed.push(name),
    isSameEntry: async (a: { name: string }, b: { name: string }) =>
      a === b || a.name === b.name,
  })
  return {
    ...actual,
    defaultAutoBackupDeps: vi.fn(() => makeTestDeps()),
  }
})

vi.mock('@/lib/backup/auto-backup-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/backup/auto-backup-store')>()
  return {
    ...actual,
    loadBackupDirectory: vi.fn(async () =>
      fixtures.loadOverride ? fixtures.loadOverride() : actual.loadBackupDirectory(),
    ),
  }
})

/** Directory handle fixture; no permission methods means granted. */
const makeHandle = (name: string): DirectoryHandle => ({ name, kind: 'directory' }) as DirectoryHandle

/**
 * Managed archive writes only — excludes staging files (#1455 PR 4 stages
 * under a non-managed name before promoting to the final name).
 */
const managedWrites = (): string[] => fixtures.written.filter(isManagedArchiveName)

/** Resolves after the microtask queue and short timers drain. */
const settle = (ms = 50): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

/** Waits once for the store's persist hydration to finish. */
const onceHydrated = async (): Promise<void> => {
  if (useStudioStore.persist.hasHydrated()) return
  await new Promise<void>((resolve) => {
    const unsubscribe = useStudioStore.persist.onFinishHydration(() => {
      unsubscribe()
      resolve()
    })
  })
}

/** Seeds a due schedule in the metadata envelope. */
const SEED_LAST_RUN_AT = '2026-11-01T00:00:00.000Z'

/** Seeds a due schedule in the metadata envelope. */
const seedDueSettings = (): void => {
  window.localStorage.setItem(
    AUTO_BACKUP_SETTINGS_KEY,
    JSON.stringify({
      ...DEFAULT_AUTO_BACKUP_SETTINGS,
      cadence: 'daily',
      lastRunAt: SEED_LAST_RUN_AT,
      lastSignature: null,
      // Acknowledge plaintext so the #1455 PR 5 gate does not interfere with
      // readiness-gating tests; the gate itself is tested at the runner level.
      plaintextAcknowledged: true,
    }),
  )
}

/** Triggers a due check through the hydration-completion channel. */
const triggerDueCheck = async (): Promise<void> => {
  await act(async () => {
    await useStudioStore.persist.rehydrate()
  })
}

/**
 * The unlock→archive chain waits on Web Locks, unlock cryptography and real
 * (fake-indexeddb) storage before the archive write lands — under CI load it
 * measured ~1.4 s against the testing-library default of 1 s (plan 252/254),
 * so every completion wait in this file budgets generously and still fails
 * fast on a real hang.
 */
const ASYNC_CHAIN_WAIT_MS = 5_000

/**
 * Per-test timeout for the unlock spec: it must exceed ASYNC_CHAIN_WAIT_MS
 * with room for the crypto/indexeddb setup before the wait, otherwise
 * Vitest's 5 s default test timeout would cap the waitFor and the named
 * budget would never be the binding constraint.
 */
const UNLOCK_SPEC_TEST_TIMEOUT_MS = 15_000

describe('useAutoBackup readiness gating', () => {
  let originalLocks: PropertyDescriptor | undefined
  let lockQueue: Promise<void>

  beforeEach(async () => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    await resetCanonicalStorageForTests()
    lockAtRestSession()
    fixtures.written = []
    fixtures.removed = []
    fixtures.archiveInputs = []
    fixtures.failWrite = false
    fixtures.loadOverride = null
    lockQueue = Promise.resolve()
    originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          _name: string,
          _options: unknown,
          operation: () => Promise<unknown>,
        ) => {
          const previous = lockQueue
          let release: () => void = () => undefined
          lockQueue = new Promise<void>((resolve) => {
            release = resolve
          })
          await previous
          try {
            return await operation()
          } finally {
            release()
          }
        },
      },
    })
    await onceHydrated()
    seedDueSettings()
    await saveBackupDirectory(makeHandle('Backups'))
    useStudioStore.setState({ entities: [RESTORED_ENTITY] })
  })

  afterEach(async () => {
    if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks)
    fixtures.loadOverride = null
    await clearBackupDirectory()
    window.localStorage.clear()
    lockAtRestSession()
    clearHydrationRefusalForVerifiedRecovery()
  })

  it('writes nothing while hydration is pending, then runs one due backup (#1328)', async () => {
    renderHook(() => useAutoBackup())
    const hasHydrated = vi
      .spyOn(useStudioStore.persist, 'hasHydrated')
      .mockReturnValue(false)
    await triggerDueCheck()
    await settle()
    expect(fixtures.written).toHaveLength(0)
    expect(loadAutoBackupSettings().lastRunAt).toBe(SEED_LAST_RUN_AT)

    hasHydrated.mockRestore()
    await triggerDueCheck()
    await waitFor(() => expect(managedWrites()).toHaveLength(1), {
      timeout: ASYNC_CHAIN_WAIT_MS,
    })
    expect(loadAutoBackupSettings().lastRunAt).not.toBeNull()
    expect(loadAutoBackupSettings().lastRunDestination).toBe('Backups')
  })

  it('writes nothing while hydration is refused, then runs after verified recovery (#1328)', async () => {
    renderHook(() => useAutoBackup())
    act(() => recordHydrationRefusal('test refusal', null, false))
    await triggerDueCheck()
    await settle()
    expect(getHydrationRefusal()).not.toBeNull()
    expect(fixtures.written).toHaveLength(0)
    expect(loadAutoBackupSettings().lastRunAt).toBe(SEED_LAST_RUN_AT)

    act(() => clearHydrationRefusalForVerifiedRecovery())
    await waitFor(() => expect(managedWrites()).toHaveLength(1), {
      timeout: ASYNC_CHAIN_WAIT_MS,
    })
    expect(loadAutoBackupSettings().lastRunAt).not.toBeNull()
  })

  it('writes nothing while the session is locked; unlock archives restored records once (#1328)', async () => {
    await act(async () => {
      const result = await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)
      expect(result.ok).toBe(true)
    })
    expect(getAtRestSessionStatus()).toBe('unlocked')
    renderHook(() => useAutoBackup())
    act(() => lockWorkspace())
    expect(getAtRestSessionStatus()).toBe('locked')
    await triggerDueCheck()
    await settle()
    expect(fixtures.written).toHaveLength(0)
    expect(loadAutoBackupSettings().lastRunAt).toBe(SEED_LAST_RUN_AT)

    await act(async () => {
      const result = await unlockWorkspace(PASSPHRASE)
      expect(result.ok).toBe(true)
    })
    await waitFor(() => expect(managedWrites()).toHaveLength(1), {
      timeout: ASYNC_CHAIN_WAIT_MS,
    })
    const corpus = fixtures.archiveInputs.at(-1) as { entities: { name: string }[] }
    expect(corpus.entities.some((entity) => entity.name === RESTORED_ENTITY.name)).toBe(true)
    expect(loadAutoBackupSettings().lastRunAt).not.toBeNull()
  }, UNLOCK_SPEC_TEST_TIMEOUT_MS)

  it('cancels a stale run when the workspace is refused while directory access is pending (#1328)', async () => {
    renderHook(() => useAutoBackup())
    let release: ((handle: DirectoryHandle | null) => void) | undefined
    let firstLoadPending = true
    fixtures.loadOverride = () => {
      if (!firstLoadPending) return Promise.resolve(makeHandle('Backups'))
      firstLoadPending = false
      return new Promise((resolve) => {
        release = resolve
      })
    }
    await triggerDueCheck()
    await settle(10)
    expect(release).toBeDefined()

    act(() => recordHydrationRefusal('mid-flight refusal', null, true))
    act(() => release?.(makeHandle('Backups')))
    await settle()
    expect(fixtures.written).toHaveLength(0)
    expect(loadAutoBackupSettings().lastRunAt).toBe(SEED_LAST_RUN_AT)

    // The workspace recovering still triggers a fresh due check.
    act(() => clearHydrationRefusalForVerifiedRecovery())
    await waitFor(() => expect(managedWrites()).toHaveLength(1), {
      timeout: ASYNC_CHAIN_WAIT_MS,
    })
    fixtures.loadOverride = null
  })

  it('does not advance settings when the run finished against another folder (#1331)', async () => {
    let call = 0
    fixtures.loadOverride = async () => {
      call += 1
      // 1: runOnce loads the handle; 2: the runner re-checks the destination
      // inside the lock; 3: the success callback sees the folder changed.
      return call <= 2 ? makeHandle('Folder A') : makeHandle('Folder B')
    }
    renderHook(() => useAutoBackup())
    await triggerDueCheck()
    await waitFor(() => expect(managedWrites()).toHaveLength(1), {
      timeout: ASYNC_CHAIN_WAIT_MS,
    })
    await settle()
    const settings = loadAutoBackupSettings()
    expect(settings.lastRunAt).toBeNull()
    // The late completion must not stamp folder A's run onto folder B, and
    // the re-baseline (destination switch) legitimately stored 'Folder A'.
    expect(settings.lastRunDestination).toBe('Folder A')
    fixtures.loadOverride = null
  })

  it('never advances run state when the write fails (#1329)', async () => {
    renderHook(() => useAutoBackup())
    fixtures.failWrite = true
    await triggerDueCheck()
    await waitFor(
      () => {
        expect(toast.error).toHaveBeenCalledWith('Automatic backup could not be written')
      },
      { timeout: ASYNC_CHAIN_WAIT_MS },
    )
    expect(fixtures.written).toHaveLength(0)
    expect(loadAutoBackupSettings().lastRunAt).toBeNull()
    fixtures.failWrite = false
  })

  it('isWorkspaceReadyForBackup refuses when canonical storage is write-failed (#1455)', async () => {
    // Unit-test the readiness gate directly: rehydrate() resets storage
    // status, so setting write-failed before triggerDueCheck() would be
    // overwritten by the getItem() success path.
    const { setStatus } = await import('@/lib/studio/canonical-storage-status')
    const { isWorkspaceReadyForBackup } = await import('./use-auto-backup')

    setStatus('indexeddb')
    expect(isWorkspaceReadyForBackup()).toBe(true)

    setStatus('write-failed', 'simulated write failure')
    expect(isWorkspaceReadyForBackup()).toBe(false)

    // Restore a healthy status so other tests are unaffected.
    setStatus('indexeddb')
    expect(isWorkspaceReadyForBackup()).toBe(true)
  })
})
