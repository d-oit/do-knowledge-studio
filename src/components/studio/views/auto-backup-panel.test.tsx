import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { AutoBackupPanel } from './auto-backup-panel'
import { useStudioStore } from '@/lib/studio/store'
import { DEFAULT_AUTO_BACKUP_SETTINGS, AUTO_BACKUP_SETTINGS_KEY } from '@/lib/studio/auto-backup'
import type { AutoBackupOutcome } from '@/lib/backup/auto-backup-runner'
import type { DirectoryHandle } from '@/lib/backup/auto-backup-store'

/** Fake handle returned by the mocked directory store (issue #1331 tests). */
const makeHandle = (name: string): DirectoryHandle => ({ name }) as DirectoryHandle

/** Mutable fixtures read by the module mocks below. */
const fixtures = vi.hoisted(() => ({
  /** Outcome the mocked runner resolves with. */
  outcome: null as AutoBackupOutcome | null,
  /** Handle the mocked directory store hands out. */
  handle: null as DirectoryHandle | null,
  /** Directory handles saved through the panel's picker flow. */
  savedHandles: [] as DirectoryHandle[],
  /** Last-run handle recorded by the mocked store (#1455). */
  lastRunHandle: null as DirectoryHandle | null,
  /** Identity comparison result; null means unavailable (#1455). */
  identityMatch: null as boolean | null,
  /** Stored settings seen when runAutoBackup is invoked (#1506). */
  storageAtRunStart: null as string | null,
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
  return {
    ...actual,
    runAutoBackup: vi.fn(
      async (
        _settings: unknown,
        _corpus: unknown,
        _dir: unknown,
        _deps: unknown,
        options?: {
          getLatestSettings?: () => unknown | Promise<unknown>
          onSuccess?: (outcome: AutoBackupOutcome) => void | Promise<void>
        },
      ) => {
        fixtures.storageAtRunStart = window.localStorage.getItem(AUTO_BACKUP_SETTINGS_KEY)
        if (options?.getLatestSettings) await options.getLatestSettings()
        const outcome = fixtures.outcome ?? { ran: false }
        if (outcome.ran && options?.onSuccess) await options.onSuccess(outcome)
        return outcome
      },
    ),
  }
})

vi.mock('@/lib/backup/auto-backup-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/backup/auto-backup-store')>()
  return {
    ...actual,
    loadBackupDirectory: vi.fn(async () => fixtures.handle),
    saveBackupDirectory: vi.fn(async (handle: DirectoryHandle) => {
      fixtures.savedHandles.push(handle)
      fixtures.handle = handle
    }),
    clearBackupDirectory: vi.fn(async () => {
      fixtures.handle = null
    }),
    loadLastRunBackupDirectory: vi.fn(async () => fixtures.lastRunHandle),
    saveLastRunBackupDirectory: vi.fn(async (handle: DirectoryHandle) => {
      fixtures.lastRunHandle = handle
    }),
    trySaveLastRunBackupDirectory: vi.fn(async (handle: DirectoryHandle) => {
      fixtures.lastRunHandle = handle
    }),
    clearLastRunBackupDirectory: vi.fn(async () => {
      fixtures.lastRunHandle = null
    }),
    compareDirectoryIdentity: vi.fn(async () => fixtures.identityMatch),
  }
})

/** In-memory localStorage standing in for the metadata envelope. */
const makeStorage = () => {
  const backing = new Map<string, string>()
  return {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => void backing.set(key, value),
    removeItem: (key: string) => void backing.delete(key),
    clear: () => backing.clear(),
  }
}

/** In-memory localStorage whose writes are rejected (#1334). */
const makeThrowingStorage = () => ({
  getItem: (key: string) => (key === AUTO_BACKUP_SETTINGS_KEY ? null : null),
  setItem: () => {
    throw new Error('quota exceeded')
  },
  removeItem: () => undefined,
  clear: () => undefined,
})

const readStoredSettings = (): Record<string, unknown> =>
  JSON.parse(window.localStorage.getItem(AUTO_BACKUP_SETTINGS_KEY) ?? '{}')

/** Makes the panel browser-capable: jsdom has no File System Access picker. */
const stubPicker = (): void => {
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => makeHandle('Picker Folder')))
}

describe('AutoBackupPanel', () => {
  beforeEach(() => {
    fixtures.outcome = null
    fixtures.handle = null
    fixtures.savedHandles = []
    fixtures.lastRunHandle = null
    fixtures.identityMatch = null
    fixtures.storageAtRunStart = null
    vi.stubGlobal('localStorage', makeStorage())
  })

  it('renders the schedule controls with the safe off default and a suggestion (#1334)', () => {
    render(<AutoBackupPanel />)
    expect(screen.getByRole('heading', { name: 'Automatic backups' })).toBeInTheDocument()
    expect(screen.getByLabelText('Schedule')).toHaveValue('off')
    expect(screen.getByLabelText('Archives to keep')).toHaveValue(4)
    expect(screen.getByText('Suggested: Weekly.')).toBeInTheDocument()
  })

  it('persists cadence and keepLast changes', async () => {
    render(<AutoBackupPanel />)
    fireEvent.change(screen.getByLabelText('Schedule'), { target: { value: 'daily' } })
    fireEvent.change(screen.getByLabelText('Archives to keep'), { target: { value: '7' } })

    await waitFor(() => {
      const stored = readStoredSettings()
      expect(stored.cadence).toBe('daily')
      expect(stored.keepLast).toBe(7)
    })
  })

  it('hides the suggestion once a cadence is chosen', () => {
    render(<AutoBackupPanel />)
    fireEvent.change(screen.getByLabelText('Schedule'), { target: { value: 'weekly' } })
    expect(screen.queryByText('Suggested: Weekly.')).not.toBeInTheDocument()
  })

  it('loads saved settings instead of defaults', () => {
    window.localStorage.setItem(
      AUTO_BACKUP_SETTINGS_KEY,
      JSON.stringify({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'off', keepLast: 2, lastRunAt: null, lastSignature: null }),
    )
    render(<AutoBackupPanel />)
    expect(screen.getByLabelText('Schedule')).toHaveValue('off')
    expect(screen.getByLabelText('Archives to keep')).toHaveValue(2)
  })

  it('warns inline and as a toast when persisting a change fails, including when disabling (#1334)', async () => {
    window.localStorage.setItem(
      AUTO_BACKUP_SETTINGS_KEY,
      JSON.stringify({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'weekly', keepLast: 4, lastRunAt: null, lastSignature: null }),
    )
    vi.stubGlobal('localStorage', makeThrowingStorage())
    render(<AutoBackupPanel />)
    // The stored cadence is unreachable through the throwing storage, so the
    // select shows the fallback; disabling from there exercises the case.
    fireEvent.change(screen.getByLabelText('Schedule'), { target: { value: 'off' } })
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/could not be saved/i)
    })
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('could not be saved'))
  })

  it('shows the unsupported-browser copy and disables the folder picker', () => {
    render(<AutoBackupPanel />)
    // jsdom has no showDirectoryPicker, so the panel is in fallback mode.
    expect(screen.getByText(/cannot write to a chosen folder/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose folder' })).toBeDisabled()
  })

  it('discloses unencrypted folder archives and links to the encrypted export (#1334)', () => {
    render(<AutoBackupPanel />)
    expect(screen.getByRole('note')).toHaveTextContent(/written unencrypted/i)
    const setView = vi.spyOn(useStudioStore.getState(), 'setView')
    fireEvent.click(screen.getByRole('button', { name: 'Open encrypted export' }))
    expect(setView).toHaveBeenCalledWith('export')
    setView.mockRestore()
  })

  it('reports every skip reason of a manual run instead of staying silent (#1331)', async () => {
    stubPicker()
    fixtures.handle = makeHandle('MyFolder')
    fixtures.outcome = { ran: false, reason: 'no-directory' }
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith('Connect a backup folder first.')
    })

    fixtures.outcome = { ran: false, reason: 'no-permission' }
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('Reconnect the backup folder'))
    })

    fixtures.outcome = { ran: false, reason: 'empty-corpus' }
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('library is empty'))
    })

    fixtures.outcome = { ran: false, reason: 'unchanged' }
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('has not changed'))
    })

    fixtures.outcome = { ran: false, reason: 'not-ready' }
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('still loading or locked'))
    })

    fixtures.outcome = { ran: false, reason: 'destination-changed' }
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('changed or was disconnected'))
    })

    fixtures.outcome = { ran: false }
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Automatic backup could not be written')
    })
  })

  it('advances destination-specific settings after a successful manual run (#1331)', async () => {
    stubPicker()
    fixtures.handle = makeHandle('MyFolder')
    fixtures.outcome = {
      ran: true,
      fileName: 'dks-backup-20261213-120000.dksb',
      signature: 'v2:sig',
      destination: 'MyFolder',
    }
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Saved dks-backup-20261213-120000.dksb.')
    })
    const stored = readStoredSettings()
    expect(stored.lastRunAt).toBeTypeOf('string')
    expect(stored.lastSignature).toBe('v2:sig')
    expect(stored.lastRunDestination).toBe('MyFolder')
  })

  it('does not advance settings when the run finished against another folder (#1331)', async () => {
    stubPicker()
    fixtures.handle = makeHandle('Folder B')
    fixtures.outcome = {
      ran: true,
      fileName: 'dks-backup-20261213-120000.dksb',
      signature: 'v2:sig',
      destination: 'Folder A',
    }
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('connected folder changed'))
    })
    // The re-baseline save (destination switch) is legitimate; the late
    // completion must not stamp a run onto the new destination.
    const stored = readStoredSettings()
    expect(stored.lastRunAt).toBeNull()
    expect(stored.lastSignature).toBeNull()
    expect(stored.lastRunDestination).toBe('Folder B')
  })

  it('warns when rotation cleanup failed but the backup stays readable (#1329)', async () => {
    stubPicker()
    fixtures.handle = makeHandle('MyFolder')
    fixtures.outcome = {
      ran: true,
      fileName: 'dks-backup-20261213-120000.dksb',
      signature: 'v2:sig',
      destination: 'MyFolder',
      cleanupFailed: true,
    }
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('older archive could not be removed'))
    })
  })

  it('re-baselines the schedule when a different folder is chosen (#1331)', async () => {
    window.localStorage.setItem(
      AUTO_BACKUP_SETTINGS_KEY,
      JSON.stringify({
        ...DEFAULT_AUTO_BACKUP_SETTINGS,
        cadence: 'daily',
        lastRunAt: '2026-12-01T00:00:00.000Z',
        lastSignature: 'v2:x',
        lastRunDestination: 'Folder A',
      }),
    )
    const picker = vi.fn(async () => makeHandle('Folder B'))
    vi.stubGlobal('showDirectoryPicker', picker)
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }))
    await waitFor(() => {
      const stored = readStoredSettings()
      expect(stored.lastRunDestination).toBe('Folder B')
      expect(stored.lastRunAt).toBeNull()
      expect(stored.lastSignature).toBeNull()
    })
    expect(fixtures.savedHandles.map((handle) => handle.name)).toEqual(['Folder B'])
    vi.unstubAllGlobals()
  })

  it('re-baselines destination settings inside the locked callback, not before the run (#1506)', async () => {
    stubPicker()
    const initial = {
      ...DEFAULT_AUTO_BACKUP_SETTINGS,
      cadence: 'daily',
      lastRunAt: '2026-12-01T00:00:00.000Z',
      lastSignature: 'v2:old',
      lastRunDestination: 'Folder A',
    }
    window.localStorage.setItem(AUTO_BACKUP_SETTINGS_KEY, JSON.stringify(initial))
    fixtures.handle = makeHandle('Folder B')
    fixtures.outcome = { ran: false, reason: 'no-permission' }
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('Reconnect'))
    })
    // When the runner started, the old stored settings were still untouched.
    expect(fixtures.storageAtRunStart).toBe(JSON.stringify(initial))
    // Inside the locked callback, the destination was re-baselined.
    expect(readStoredSettings().lastRunDestination).toBe('Folder B')
    expect(readStoredSettings().lastRunAt).toBeNull()
    expect(readStoredSettings().lastSignature).toBeNull()
  })

  it('keeps prior settings when the picker is cancelled (#1331)', async () => {
    window.localStorage.setItem(
      AUTO_BACKUP_SETTINGS_KEY,
      JSON.stringify({
        ...DEFAULT_AUTO_BACKUP_SETTINGS,
        cadence: 'daily',
        lastRunAt: '2026-12-01T00:00:00.000Z',
        lastRunDestination: 'Folder A',
      }),
    )
    const picker = vi.fn(async () => {
      throw new DOMException('user cancelled', 'AbortError')
    })
    vi.stubGlobal('showDirectoryPicker', picker)
    render(<AutoBackupPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }))
    await waitFor(() => {
      expect(picker).toHaveBeenCalled()
    })
    expect(readStoredSettings().lastRunAt).toBe('2026-12-01T00:00:00.000Z')
    vi.unstubAllGlobals()
  })
})
