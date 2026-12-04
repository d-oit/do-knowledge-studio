import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AutoBackupPanel } from './auto-backup-panel'
import { DEFAULT_AUTO_BACKUP_SETTINGS, AUTO_BACKUP_SETTINGS_KEY } from '@/lib/studio/auto-backup'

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

describe('AutoBackupPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeStorage())
  })

  it('renders the schedule controls with the default cadence', () => {
    render(<AutoBackupPanel />)
    expect(screen.getByRole('heading', { name: 'Automatic backups' })).toBeInTheDocument()
    expect(screen.getByLabelText('Schedule')).toHaveValue('weekly')
    expect(screen.getByLabelText('Archives to keep')).toHaveValue(4)
  })

  it('persists cadence and keepLast changes', async () => {
    render(<AutoBackupPanel />)
    fireEvent.change(screen.getByLabelText('Schedule'), { target: { value: 'daily' } })
    fireEvent.change(screen.getByLabelText('Archives to keep'), { target: { value: '7' } })

    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem(AUTO_BACKUP_SETTINGS_KEY) ?? '{}')
      expect(stored.cadence).toBe('daily')
      expect(stored.keepLast).toBe(7)
    })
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

  it('shows the unsupported-browser copy and disables the folder picker', () => {
    render(<AutoBackupPanel />)
    // jsdom has no showDirectoryPicker, so the panel is in fallback mode.
    expect(screen.getByText(/cannot write to a chosen folder/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose folder' })).toBeDisabled()
  })
})
