import type { ComponentProps } from 'react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { BackupPanel } from './backup-panel'
import { buildBackupArchive } from '@/lib/backup/archive'
import type { Claim, Entity } from '@/lib/studio/types'

const downloadBlob = vi.hoisted(() => vi.fn())
vi.mock('./export-types', () => ({
  downloadBlob,
  todayStamp: () => '2026-10-31',
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

const mockAnnounce = vi.hoisted(() => vi.fn())
vi.mock('@/lib/a11y/announcer', () => ({
  useAnnouncer: () => mockAnnounce,
}))

const mockEstimate = vi.hoisted(() => vi.fn())
vi.mock('@/lib/studio/recovery-snapshot-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/studio/recovery-snapshot-store')>()),
  estimateRecoverySnapshotExclusion: mockEstimate,
}))

import { toast } from 'sonner'
const entity: Entity = {
  id: 'backup-entity',
  name: 'Backup Entity',
  type: 'note',
  description: '',
  content: 'Backup content',
  tags: [],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
}

type ImportWithRollback = ComponentProps<typeof BackupPanel>['importWithRollback']

const successfulImport: ImportWithRollback = () => ({
  success: true,
  backupPersisted: true,
})

const renderPanel = (importWithRollback: ImportWithRollback = vi.fn(successfulImport)) =>
  render(
    <BackupPanel
      entities={[entity]}
      claims={[]}
      importWithRollback={importWithRollback}
    />,
  )

describe('BackupPanel', () => {
  beforeEach(() => {
    downloadBlob.mockClear()
    vi.clearAllMocks()
    // Default: a recovery copy WOULD be kept, so no pre-apply offer appears.
    mockEstimate.mockReturnValue(null)
  })

  /** Selects a valid archive so the restore preview opens. */
  const openPreview = async (importWithRollback: ImportWithRollback) => {
    renderPanel(importWithRollback)
    const raw = await buildBackupArchive({
      entities: [entity],
      claims: [],
      appVersion: '0.1.0',
    })
    const file = new File([raw], 'backup.dksb', { type: 'application/json' })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Restore preview/i })).toBeInTheDocument()
    })
  }

  it('builds and downloads a verified archive', async () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /Download backup/i }))

    await waitFor(() => {
      expect(downloadBlob).toHaveBeenCalledTimes(1)
    })
    const [filename, blob] = downloadBlob.mock.calls[0] as [string, Blob]
    expect(filename).toBe('do-knowledge-studio-backup-2026-10-31.dksb')
    const raw = await blob.text()
    expect(JSON.parse(raw)).toMatchObject({ format: 'do-knowledge-studio-backup' })
  })

  it('previews a valid archive and applies a replace through the store action', async () => {
    const importWithRollback = vi.fn((_entities: Entity[], _claims: Claim[]) => ({
      success: true as const,
      backupPersisted: true,
    }))
    renderPanel(importWithRollback)
    const raw = await buildBackupArchive({
      entities: [entity],
      claims: [],
      appVersion: '0.1.0',
    })
    const file = new File([raw], 'backup.dksb', { type: 'application/json' })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement

    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Restore preview/i })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /Replace library/i }))

    await waitFor(() => {
      expect(importWithRollback).toHaveBeenCalledTimes(1)
    })
    expect(importWithRollback.mock.calls[0][0]).toEqual([entity])
  })

  it('reports a corrupt archive without calling the store', async () => {
    const importWithRollback = vi.fn()
    renderPanel(importWithRollback)
    const file = new File(['{"format":"broken"}'], 'backup.dksb', { type: 'application/json' })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement

    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })
    expect(importWithRollback).not.toHaveBeenCalled()
  })

  it('warns instead of a green success when no recovery copy was kept', async () => {
    const importWithRollback = vi.fn((_entities: Entity[], _claims: Claim[]) => ({
      success: true as const,
      backupPersisted: false,
      backupFailure: 'too-large' as const,
    }))
    await openPreview(importWithRollback)

    fireEvent.click(screen.getByRole('button', { name: /Replace library/i }))

    await waitFor(() => {
      expect(toast.warning).toHaveBeenCalledWith(
        'Backup applied — but no recovery copy was kept',
        { description: expect.stringContaining('too large') },
      )
    })
    // The green success toast must not also fire: there is no way back to the
    // replaced library (#1333).
    expect(toast.success).not.toHaveBeenCalledWith('Backup restored', expect.anything())
    // The outcome is announced, not only toasted.
    expect(mockAnnounce).toHaveBeenCalledWith(expect.stringContaining('no recovery copy'))
  })

  it('announces and toasts a clean success when a recovery copy was kept', async () => {
    await openPreview(vi.fn(successfulImport))

    fireEvent.click(screen.getByRole('button', { name: /Replace library/i }))

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Backup restored', expect.anything())
    })
    expect(toast.warning).not.toHaveBeenCalled()
    expect(mockAnnounce).toHaveBeenCalledWith(expect.stringContaining('Backup restored'))
  })

  it('offers a manual backup first when the recovery copy is a known exclusion', async () => {
    mockEstimate.mockReturnValue('encrypted')
    const importWithRollback = vi.fn(successfulImport)
    await openPreview(importWithRollback)

    const suggestion = screen.getByTestId('manual-backup-suggestion')
    expect(suggestion.getAttribute('role')).toBe('alert')

    fireEvent.click(screen.getByRole('button', { name: /Download a manual backup first/i }))
    await waitFor(() => {
      expect(downloadBlob).toHaveBeenCalledTimes(1)
    })
    // The suggestion never applied anything by itself.
    expect(importWithRollback).not.toHaveBeenCalled()
  })

  it('hides the manual-backup offer when a recovery copy would be kept', async () => {
    mockEstimate.mockReturnValue(null)
    await openPreview(vi.fn(successfulImport))

    expect(screen.queryByTestId('manual-backup-suggestion')).toBeNull()
  })

  it('leaves the library untouched when the preview is cancelled', async () => {
    const importWithRollback = vi.fn(successfulImport)
    await openPreview(importWithRollback)

    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Restore preview/i })).not.toBeInTheDocument()
    })
    expect(importWithRollback).not.toHaveBeenCalled()
  })
})
