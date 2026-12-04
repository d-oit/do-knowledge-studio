import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import {
  loadBackupDirectory,
  saveBackupDirectory,
  clearBackupDirectory,
  queryBackupPermission,
  requestBackupPermission,
  type DirectoryHandle,
} from './auto-backup-store'

describe('auto-backup handle store', () => {
  it('round-trips a directory handle through IndexedDB', async () => {
    const handle = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    await saveBackupDirectory(handle)
    const loaded = await loadBackupDirectory()
    expect(loaded?.name).toBe('Backups')
    await clearBackupDirectory()
    expect(await loadBackupDirectory()).toBeNull()
  })

  it('reports no handle when none was saved', async () => {
    expect(await loadBackupDirectory()).toBeNull()
  })

  it('treats handles without permission methods as granted', async () => {
    const handle = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    expect(await queryBackupPermission(handle)).toBe('granted')
    expect(await requestBackupPermission(handle)).toBe('granted')
  })

  it('passes through real permission methods', async () => {
    const handle = {
      name: 'Backups',
      kind: 'directory',
      queryPermission: async () => 'prompt' as PermissionState,
      requestPermission: async () => 'granted' as PermissionState,
    } as unknown as DirectoryHandle
    expect(await queryBackupPermission(handle)).toBe('prompt')
    expect(await requestBackupPermission(handle)).toBe('granted')
  })
})
