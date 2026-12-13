import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'

const { mockRestoreFromRecovery } = vi.hoisted(() => ({
  mockRestoreFromRecovery: vi.fn(),
}))

vi.mock('@/lib/studio/recovery-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/studio/recovery-helpers')>()),
  restoreFromRecovery: mockRestoreFromRecovery,
}))

const { mockToast, mockAnnounce } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  mockAnnounce: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: mockToast }))
vi.mock('@/lib/a11y/announcer', () => ({ useAnnouncer: () => mockAnnounce }))

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

import { RecoveryBanner } from './recovery-banner'

/** The summary the app-shell passes once a restorable snapshot exists. */
const SUMMARY = { entityCount: 2, claimCount: 1, timestamp: 1760000000000, isImmediatePreImport: true }

const renderBanner = () =>
  render(<RecoveryBanner summary={SUMMARY} />)

const clickRestore = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Restore it' }))
  })
  const confirmButtons = screen.queryAllByRole('button', { name: 'Restore it' })
  if (confirmButtons.length > 0) {
    await act(async () => {
      fireEvent.click(confirmButtons[confirmButtons.length - 1])
    })
  }
}

describe('RecoveryBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('describes what the snapshot holds', () => {
    renderBanner()

    expect(screen.getByTestId('recovery-banner')).toBeDefined()
    // The counts are interpolated into the banner's body copy.
    expect(screen.getByText(/2 entities and 1 claim/)).toBeDefined()
  })

  it('sizes the title with the shared body-lg scale token, not an arbitrary px value', () => {
    renderBanner()

    const title = screen.getByRole('heading', { level: 2 })
    expect(title.className).toContain('text-body-lg')
    expect(title.className).not.toContain('text-[15px]')
  })

  it('reports a clean restore and takes the offer away', async () => {
    mockRestoreFromRecovery.mockResolvedValue({ success: true, snapshotCleared: true })
    renderBanner()

    await clickRestore()

    expect(mockRestoreFromRecovery).toHaveBeenCalledTimes(1)
    expect(mockToast.success).toHaveBeenCalledWith('Previous library restored')
    expect(mockToast.warning).not.toHaveBeenCalled()
    expect(mockAnnounce).toHaveBeenCalledWith('Previous library restored')
    expect(screen.queryByTestId('recovery-banner')).toBeNull()
  })

  it('tells the user when the restore landed but the snapshot survived', async () => {
    // The typed outcome exists for this case: storage refused to drop the
    // snapshot, so the offer comes back after a reload and a second restore
    // would replace the library with that older copy. A plain success toast
    // would be a false claim about what is still on disk (GitNexus on #925).
    mockRestoreFromRecovery.mockResolvedValue({ success: true, snapshotCleared: false })
    renderBanner()

    await clickRestore()

    expect(mockToast.success).not.toHaveBeenCalled()
    expect(mockToast.warning).toHaveBeenCalledWith(
      'Previous library restored. The backup could not be removed, so the restore offer will return after a reload.',
      { description: expect.stringContaining('would not delete the recovery copy') },
    )
    expect(mockAnnounce).toHaveBeenCalledWith(
      'Previous library restored. The backup could not be removed, so the restore offer will return after a reload.',
    )
    // The restored library is on screen; only the offer goes away.
    expect(screen.queryByTestId('recovery-banner')).toBeNull()
  })

  it('keeps the offer up when the restore fails', async () => {
    mockRestoreFromRecovery.mockResolvedValue({ success: false, error: 'storage is blocked' })
    renderBanner()

    await clickRestore()

    expect(mockToast.error).toHaveBeenCalledWith('Could not restore the previous library', {
      description: 'storage is blocked',
    })
    expect(screen.getByTestId('recovery-banner')).toBeDefined()
  })

  it('disables the trigger while a restore is in flight and re-enables after a failure', async () => {
    let release!: (value: { success: false; error: string }) => void
    mockRestoreFromRecovery.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    renderBanner()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore it' }))
    })
    // Confirming inside the dialog starts the async restore.
    const confirmButtons = screen.getAllByRole('button', { name: 'Restore it' })
    await act(async () => {
      fireEvent.click(confirmButtons[confirmButtons.length - 1])
    })

    const triggers = screen.getAllByRole('button', { name: 'Restore it' })
    expect(triggers[0]?.getAttribute('disabled')).not.toBeNull()
    // A disabled trigger cannot start a duplicate restore (jsdom suppresses
    // clicks on disabled buttons).
    await act(async () => {
      fireEvent.click(triggers[0] as HTMLButtonElement)
    })
    expect(mockRestoreFromRecovery).toHaveBeenCalledTimes(1)

    release({ success: false, error: 'still blocked' })
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Restore it' }).getAttribute('disabled')).toBeNull()
  })

  it('hides the offer for the session without touching the snapshot', async () => {
    renderBanner()

    const hideButtons = screen.getAllByRole('button', { name: 'Hide for this page session' })
    await act(async () => {
      fireEvent.click(hideButtons[hideButtons.length - 1])
    })

    // Dismissal is local state only: restoring is the caller's job, and the
    // bytes stay in storage (a reload brings the offer back).
    expect(mockRestoreFromRecovery).not.toHaveBeenCalled()
    expect(screen.queryByTestId('recovery-banner')).toBeNull()
  })

  it('does not execute restore if confirmation is cancelled', async () => {
    renderBanner()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore it' }))
    })

    expect(screen.getByText('Restore Pre-Import Snapshot?')).toBeDefined()

    const hideButtons = screen.getAllByRole('button', { name: 'Hide for this page session' })
    await act(async () => {
      fireEvent.click(hideButtons[hideButtons.length - 1])
    })

    expect(mockRestoreFromRecovery).not.toHaveBeenCalled()
    expect(screen.getByTestId('recovery-banner')).toBeDefined()
  })

  it('distinguishes immediate backup vs stale backup in badge and copy', () => {
    const { unmount } = render(
      <RecoveryBanner
        summary={{
          entityCount: 3,
          claimCount: 0,
          timestamp: 1760000000000,
          isImmediatePreImport: true,
        }}
      />,
    )
    expect(screen.getByText('Immediate Backup')).toBeDefined()
    unmount()

    render(
      <RecoveryBanner
        summary={{
          entityCount: 3,
          claimCount: 0,
          timestamp: 1760000000000,
          isImmediatePreImport: false,
        }}
      />,
    )
    expect(screen.getByText('Stale Backup')).toBeDefined()
  })
})
