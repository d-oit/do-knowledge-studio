import '@/test/fake-idb'
import { describe, it, expect } from 'vitest'
import {
  loadBackupDirectory,
  saveBackupDirectory,
  clearBackupDirectory,
  loadLastRunBackupDirectory,
  saveLastRunBackupDirectory,
  trySaveLastRunBackupDirectory,
  clearLastRunBackupDirectory,
  compareDirectoryIdentity,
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

  it('round-trips the last-run handle independently of the connected handle (#1455)', async () => {
    const connected = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    const lastRun = { name: 'Archive', kind: 'directory' } as unknown as DirectoryHandle
    await saveBackupDirectory(connected)
    await saveLastRunBackupDirectory(lastRun)
    expect((await loadBackupDirectory())?.name).toBe('Backups')
    expect((await loadLastRunBackupDirectory())?.name).toBe('Archive')
    // Clearing the connected handle must not clear the last-run handle.
    await clearBackupDirectory()
    expect(await loadBackupDirectory()).toBeNull()
    expect((await loadLastRunBackupDirectory())?.name).toBe('Archive')
    await clearLastRunBackupDirectory()
    expect(await loadLastRunBackupDirectory()).toBeNull()
  })

  it('returns null from compareDirectoryIdentity when no previous handle exists (#1455)', async () => {
    const current = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    expect(await compareDirectoryIdentity(current, null)).toBeNull()
  })

  it('returns null from compareDirectoryIdentity when isSameEntry is unavailable (#1455)', async () => {
    const current = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    const previous = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    expect(await compareDirectoryIdentity(current, previous)).toBeNull()
  })

  it('delegates to isSameEntry when available (#1455)', async () => {
    const previous = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    const sameCurrent = {
      name: 'Backups',
      kind: 'directory',
      isSameEntry: async () => true,
    } as unknown as DirectoryHandle
    const differentCurrent = {
      name: 'Backups',
      kind: 'directory',
      isSameEntry: async () => false,
    } as unknown as DirectoryHandle
    expect(await compareDirectoryIdentity(sameCurrent, previous)).toBe(true)
    expect(await compareDirectoryIdentity(differentCurrent, previous)).toBe(false)
  })

  it('returns null from compareDirectoryIdentity when isSameEntry throws (#1455)', async () => {
    const previous = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    const current = {
      name: 'Backups',
      kind: 'directory',
      isSameEntry: async () => {
        throw new Error('SecurityError')
      },
    } as unknown as DirectoryHandle
    expect(await compareDirectoryIdentity(current, previous)).toBeNull()
  })

  it('trySaveLastRunBackupDirectory persists the handle (#1455 review)', async () => {
    const handle = { name: 'Backups', kind: 'directory' } as unknown as DirectoryHandle
    await trySaveLastRunBackupDirectory(handle)
    expect((await loadLastRunBackupDirectory())?.name).toBe('Backups')
    await clearLastRunBackupDirectory()
  })
})
