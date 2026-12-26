import { describe, it, expect, vi } from 'vitest'
import {
  runAutoBackup,
  defaultAutoBackupDeps,
  type AutoBackupCorpus,
  type AutoBackupDeps,
} from './auto-backup-runner'
import {
  corpusSignature,
  isBackupDue,
  DEFAULT_AUTO_BACKUP_SETTINGS,
  type AutoBackupSettings,
} from '@/lib/studio/auto-backup'
import type { DirectoryHandle } from './auto-backup-store'

/**
 * Corpus fixture: the full persisted shape feeds the v2 signature gates here
 * (buildArchive is stubbed), so the full Entity shape is not needed.
 */
const CORPUS = {
  entities: [{ id: 'e1', updatedAt: '2026-12-04T10:00:00.000Z', content: 'body' }],
  claims: [],
  graph: { nodes: [], edges: [] },
  mindMap: { nodes: [], edges: [] },
  links: [],
  tags: [],
  graphViews: [],
  customEntityTypes: [],
} as unknown as AutoBackupCorpus

/** Settings that make the due-gate pass immediately. */
const dueSettings: AutoBackupSettings = {
  ...DEFAULT_AUTO_BACKUP_SETTINGS,
  cadence: 'daily',
  lastRunAt: '2026-12-03T00:00:00.000Z',
  lastRunDestination: 'Backups',
}

/** Directory handle fixture carrying the folder name (issue #1331). */
const makeDir = (name = 'Backups'): DirectoryHandle => ({ name }) as DirectoryHandle

/** Records calls and hands back canned archive listings. */
const makeDeps = (existingNewestFirst: string[] = []): AutoBackupDeps & {
  written: string[]
  removed: string[]
} => {
  const written: string[] = []
  const removed: string[] = []
  const rawArchive = '{"format":"do-knowledge-studio-backup"}'
  return {
    now: () => new Date('2026-12-04T11:00:00Z'),
    isDue: isBackupDue,
    buildArchive: vi.fn(async () => rawArchive),
    listArchives: vi.fn(async () =>
      [...existingNewestFirst, ...written].sort().reverse(),
    ),
    writeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => void written.push(name)),
    // Read-back returns the same raw content the build produced (#1455).
    readArchive: vi.fn(async () => rawArchive),
    // Default mock: verification passes. Tests override to simulate failure.
    verifyArchive: vi.fn(async () => ({ ok: true })),
    removeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => void removed.push(name)),
    written,
    removed,
  }
}

describe('runAutoBackup', () => {
  it('writes the verified archive with a sortable name', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)

    expect(outcome.ran).toBe(true)
    expect(outcome.fileName).toBe('dks-backup-20261204-110000.dksb')
    expect(deps.written).toEqual(['dks-backup-20261204-110000.dksb'])
  })

  it('returns the computed signature and destination in the outcome (#1330, #1331)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir('MyFolder'), deps)
    expect(outcome.signature).toBe(corpusSignature(CORPUS))
    expect(outcome.destination).toBe('MyFolder')
  })

  it('skips when off, not due, directory-less, or corpus unchanged', async () => {
    const deps = makeDeps()
    const off = await runAutoBackup({ ...dueSettings, cadence: 'off' }, CORPUS, makeDir(), deps)
    expect(off.reason).toBe('off')
    const notDue = await runAutoBackup(
      { ...dueSettings, lastRunAt: '2026-12-04T10:59:00.000Z' },
      CORPUS,
      makeDir(),
      deps,
    )
    expect(notDue.reason).toBe('not-due')
    expect((await runAutoBackup(dueSettings, CORPUS, null, deps)).reason).toBe('no-directory')
    const unchanged = { ...dueSettings, lastSignature: corpusSignature(CORPUS) }
    expect((await runAutoBackup(unchanged, CORPUS, makeDir(), deps)).reason).toBe('unchanged')
    expect(deps.buildArchive).not.toHaveBeenCalled()
  })

  it('runs once when the stored signature is legacy (pre-v2) (#1330)', async () => {
    const deps = makeDeps()
    const legacy = { ...dueSettings, lastSignature: '2:1:2026-12-04T10:00:00.000Z:abc:def' }
    const outcome = await runAutoBackup(legacy, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
  })

  it('does not skip an unchanged signature for a different destination (#1331)', async () => {
    const deps = makeDeps()
    const otherFolder = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunDestination: 'Other Folder',
    }
    const outcome = await runAutoBackup(otherFolder, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
  })

  // #1455 PR 3: directory identity must not rely on the name string alone.
  // Two distinct directories can share a display name; suppressing on name
  // match alone can skip a required first backup into the new directory.

  it('runs when isSameEntry reports a different handle despite the same name (#1455)', async () => {
    const deps = makeDeps()
    const previous = makeDir('Backups')
    const current = makeDir('Backups')
    deps.isSameEntry = vi.fn(async () => false)
    const settings = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunDestination: 'Backups',
    }
    const outcome = await runAutoBackup(settings, CORPUS, current, deps, {
      previousHandle: previous,
    })
    expect(deps.isSameEntry).toHaveBeenCalledWith(current, previous)
    expect(outcome.ran).toBe(true)
    expect(outcome.reason).not.toBe('unchanged')
  })

  it('suppresses when isSameEntry confirms the same handle and the signature matches (#1455)', async () => {
    const deps = makeDeps()
    const previous = makeDir('Backups')
    const current = makeDir('Backups')
    deps.isSameEntry = vi.fn(async () => true)
    const settings = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunDestination: 'Backups',
    }
    const outcome = await runAutoBackup(settings, CORPUS, current, deps, {
      previousHandle: previous,
    })
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('unchanged')
    expect(deps.buildArchive).not.toHaveBeenCalled()
  })

  it('runs when isSameEntry is unavailable — name alone must not suppress (#1455)', async () => {
    const deps = makeDeps()
    // No isSameEntry dep: identity cannot be confirmed.
    const previous = makeDir('Backups')
    const current = makeDir('Backups')
    const settings = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunDestination: 'Backups',
    }
    const outcome = await runAutoBackup(settings, CORPUS, current, deps, {
      previousHandle: previous,
    })
    expect(outcome.ran).toBe(true)
    expect(outcome.reason).not.toBe('unchanged')
  })

  it('runs when no previous handle was recorded — identity unknown (#1455)', async () => {
    const deps = makeDeps()
    deps.isSameEntry = vi.fn(async () => true)
    const settings = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunDestination: 'Backups',
    }
    const outcome = await runAutoBackup(settings, CORPUS, makeDir('Backups'), deps, {
      previousHandle: null,
    })
    // previousHandle: null means the caller checked and none was recorded.
    // Identity cannot be confirmed, so the backup must run.
    expect(outcome.ran).toBe(true)
    expect(deps.isSameEntry).not.toHaveBeenCalled()
  })

  it('falls back to name comparison when previousHandle is not provided (backward compat) (#1455)', async () => {
    const deps = makeDeps()
    const settings = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunDestination: 'Backups',
    }
    // No previousHandle option at all — legacy caller. Name comparison applies.
    const outcome = await runAutoBackup(settings, CORPUS, makeDir('Backups'), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('unchanged')
  })

  it('bypasses the unchanged check for explicit runs (#1331)', async () => {
    const deps = makeDeps()
    const unchanged = {
      ...dueSettings,
      lastSignature: corpusSignature(CORPUS),
      lastRunAt: new Date('2026-12-04T10:00:00Z').toISOString(),
    }
    const outcome = await runAutoBackup(unchanged, CORPUS, makeDir(), deps, {
      ignoreSchedule: true,
      ignoreUnchanged: true,
    })
    expect(outcome.ran).toBe(true)
    expect(deps.written).toHaveLength(1)
  })

  it('does not write an empty corpus', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, { entities: [], claims: [] }, makeDir(), deps)
    expect(outcome).toEqual({ ran: false, reason: 'empty-corpus' })
  })

  it('refuses to write when the workspace is not ready (#1328)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps, {
      isReady: () => false,
    })
    expect(outcome).toEqual({ ran: false, reason: 'not-ready' })
    expect(deps.buildArchive).not.toHaveBeenCalled()
    expect(deps.written).toHaveLength(0)
    expect(deps.removed).toHaveLength(0)
  })

  it('re-checks readiness right before the write phase (#1328)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps, {
      isReady: () => true,
    })
    expect(outcome.ran).toBe(true)
    expect(deps.written).toHaveLength(1)
  })

  it('rotates beyond keepLast, newest first, protecting the just-written file', async () => {
    const deps = makeDeps([
      'dks-backup-20261203-090000.dksb',
      'dks-backup-20261202-090000.dksb',
      'dks-backup-20261201-090000.dksb',
    ])
    await runAutoBackup({ ...dueSettings, keepLast: 2 }, CORPUS, makeDir(), deps)
    // The new file occupies one slot, so only one older archive is kept.
    expect(deps.removed).toEqual([
      'dks-backup-20261202-090000.dksb',
      'dks-backup-20261201-090000.dksb',
    ])
  })

  it('deletes nothing at keepLast=1 (#1329)', async () => {
    const deps = makeDeps([
      'dks-backup-20261203-090000.dksb',
      'dks-backup-20261202-090000.dksb',
    ])
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    expect(deps.removed).toEqual([])
  })

  it('never deletes the just-written file after clock rollback (#1329)', async () => {
    const deps = makeDeps(['dks-backup-20261204-110000.dksb'])
    deps.now = () => new Date('2026-12-01T11:00:00Z')
    const rolledBack = { ...dueSettings, keepLast: 2, lastRunAt: '2026-11-20T00:00:00.000Z' }
    const outcome = await runAutoBackup(rolledBack, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    expect(deps.written).toEqual(['dks-backup-20261201-110000.dksb'])
    // The older-stamped new file must survive the rotation pass.
    expect(deps.removed).toEqual([])
  })

  it('reserves a fresh -N name instead of truncating on a same-second collision (#1329)', async () => {
    const deps = makeDeps(['dks-backup-20261204-110000.dksb'])
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    expect(deps.written).toEqual(['dks-backup-20261204-110000-1.dksb'])
    expect(deps.removed).toEqual([])
  })

  it('reports cleanup failure separately and keeps the new backup (#1329)', async () => {
    const deps = makeDeps([
      'dks-backup-20261203-090000.dksb',
      'dks-backup-20261202-090000.dksb',
      'dks-backup-20261201-090000.dksb',
      'dks-backup-20261130-090000.dksb',
    ])
    deps.removeArchive = vi.fn(async (_dir: DirectoryHandle, name: string) => {
      void deps.removed.push(name)
      throw new Error('locked by another process')
    })
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 2 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    expect(outcome.fileName).toBe('dks-backup-20261204-110000.dksb')
    expect(outcome.cleanupFailed).toBe(true)
  })

  it('never triggers deletion when the write fails (#1329)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    deps.writeArchive = vi.fn(async () => {
      throw new Error('disk full')
    })
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(deps.removed).toEqual([])
  })

  it('reports a build failure without throwing', async () => {
    const deps = makeDeps()
    deps.buildArchive = vi.fn(async () => {
      throw new Error('disk full')
    })
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(deps.written).toHaveLength(0)
  })

  it('ignores the schedule gates for a manual run but keeps the others', async () => {
    const deps = makeDeps()
    const offSettings = { ...dueSettings, cadence: 'off' as const }
    const manual = await runAutoBackup(offSettings, CORPUS, makeDir(), deps, {
      ignoreSchedule: true,
    })
    expect(manual.ran).toBe(true)
    expect(
      (await runAutoBackup(offSettings, CORPUS, null, deps, { ignoreSchedule: true })).reason,
    ).toBe('no-directory')
  })

  it('reads back and verifies the archive before reporting success (#1455)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    expect(deps.readArchive).toHaveBeenCalledTimes(1)
    expect(deps.verifyArchive).toHaveBeenCalledTimes(1)
  })

  it('reports verification-failed and removes the unverified archive on read-back failure (#1455)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    deps.readArchive = vi.fn(async () => {
      throw new Error('file disappeared after write')
    })
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    // The unverified just-written file is removed so a later rotation cannot
    // count it as newest (#1455 review). The pre-existing valid archive is
    // NOT touched.
    expect(deps.removed).toEqual([outcome.fileName])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
  })

  it('reports verification-failed and removes the unverified archive when verification rejects (#1455)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    deps.verifyArchive = vi.fn(async () => ({
      ok: false,
      errors: ['digest mismatch'],
    }))
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    expect(deps.removed).toEqual([outcome.fileName])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
  })

  it('does not advance rotation when the written archive is corrupt (#1455)', async () => {
    const deps = makeDeps([
      'dks-backup-20261203-090000.dksb',
      'dks-backup-20261202-090000.dksb',
    ])
    // Simulate a short write: read-back returns truncated content.
    deps.readArchive = vi.fn(async () => '{"format":"do-knowledge-studio-backup"')
    deps.verifyArchive = vi.fn(async () => ({
      ok: false,
      errors: ['backup file is not valid JSON'],
    }))
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.verificationFailed).toBe(true)
    // Only the unverified new file is removed; both pre-existing archives
    // survive.
    expect(deps.removed).toEqual([outcome.fileName])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
    expect(deps.removed).not.toContain('dks-backup-20261202-090000.dksb')
  })

  it('still reports verification-failed when removing the unverified archive also fails (#1455)', async () => {
    const deps = makeDeps()
    deps.verifyArchive = vi.fn(async () => ({ ok: false, errors: ['corrupt'] }))
    deps.removeArchive = vi.fn(async () => {
      throw new Error('permission revoked')
    })
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
  })
})

describe('defaultAutoBackupDeps.listArchives', () => {
  it('filters and sorts archive names newest first', async () => {
    const deps = defaultAutoBackupDeps()
    const fakeEntries: [string, null][] = [
      ['dks-backup-20261201-000000.dksb', null],
      ['notes.txt', null],
      ['dks-backup-20261202-000000.dksb', null],
    ]
    const dir = {
      entries: async function* () {
        for (const pair of fakeEntries) yield pair
      },
    } as unknown as DirectoryHandle
    expect(await deps.listArchives(dir)).toEqual([
      'dks-backup-20261202-000000.dksb',
      'dks-backup-20261201-000000.dksb',
    ])
  })

  it('excludes user-renamed copies from rotation candidates (#1329)', async () => {
    const deps = defaultAutoBackupDeps()
    const fakeEntries: [string, null][] = [
      ['dks-backup-z.dksb', null],
      ['dks-backup-20261202-000000.dksb', null],
      ['dks-backup-20261201-000000.dksb', null],
    ]
    const dir = {
      entries: async function* () {
        for (const pair of fakeEntries) yield pair
      },
    } as unknown as DirectoryHandle
    expect(await deps.listArchives(dir)).toEqual([
      'dks-backup-20261202-000000.dksb',
      'dks-backup-20261201-000000.dksb',
    ])
  })
})
