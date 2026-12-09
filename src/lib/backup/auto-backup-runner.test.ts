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
 * Corpus fixture: only `updatedAt` feeds the gates here (buildArchive is
 * stubbed), so the full Entity shape is not needed.
 */
const CORPUS = {
  entities: [{ updatedAt: '2026-12-04T10:00:00.000Z' }],
  claims: [],
} as unknown as AutoBackupCorpus

/** Settings that make the due-gate pass immediately. */
const dueSettings: AutoBackupSettings = {
  ...DEFAULT_AUTO_BACKUP_SETTINGS,
  cadence: 'daily',
  lastRunAt: '2026-12-03T00:00:00.000Z',
}

/** Records calls and hands back canned archive listings. */
const makeDeps = (existingNewestFirst: string[] = []): AutoBackupDeps & {
  written: string[]
  removed: string[]
} => {
  const written: string[] = []
  const removed: string[] = []
  return {
    now: () => new Date('2026-12-04T11:00:00Z'),
    isDue: isBackupDue,
    buildArchive: vi.fn(async () => '{"format":"do-knowledge-studio-backup"}'),
    listArchives: vi.fn(async () =>
      [...existingNewestFirst, ...written].sort().reverse(),
    ),
    writeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => void written.push(name)),
    removeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => void removed.push(name)),
    written,
    removed,
  }
}

describe('runAutoBackup', () => {
  it('writes the verified archive with a sortable name', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, {} as DirectoryHandle, deps)

    expect(outcome.ran).toBe(true)
    expect(outcome.fileName).toBe('dks-backup-20261204-110000.dksb')
    expect(deps.written).toEqual(['dks-backup-20261204-110000.dksb'])
  })

  it('skips when off, not due, directory-less, or corpus unchanged', async () => {
    const deps = makeDeps()
    const off = await runAutoBackup({ ...dueSettings, cadence: 'off' }, CORPUS, {} as DirectoryHandle, deps)
    expect(off.reason).toBe('off')
    const notDue = await runAutoBackup(
      { ...dueSettings, lastRunAt: '2026-12-04T10:59:00.000Z' },
      CORPUS,
      {} as DirectoryHandle,
      deps,
    )
    expect(notDue.reason).toBe('not-due')
    expect((await runAutoBackup(dueSettings, CORPUS, null, deps)).reason).toBe('no-directory')
    const unchanged = { ...dueSettings, lastSignature: corpusSignature(CORPUS) }
    expect((await runAutoBackup(unchanged, CORPUS, {} as DirectoryHandle, deps)).reason).toBe('unchanged')
    expect(deps.buildArchive).not.toHaveBeenCalled()
  })

  it('does not write an empty corpus', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, { entities: [], claims: [] }, {} as DirectoryHandle, deps)
    expect(outcome).toEqual({ ran: false, reason: 'empty-corpus' })
  })

  it('rotates beyond keepLast, newest first', async () => {
    const deps = makeDeps(['dks-backup-20261203.dksb', 'dks-backup-20261202.dksb'])
    await runAutoBackup({ ...dueSettings, keepLast: 2 }, CORPUS, {} as DirectoryHandle, deps)
    expect(deps.removed).toEqual(['dks-backup-20261202.dksb'])
  })

  it('reports a write failure without throwing', async () => {
    const deps = makeDeps()
    deps.buildArchive = vi.fn(async () => {
      throw new Error('disk full')
    })
    const outcome = await runAutoBackup(dueSettings, CORPUS, {} as DirectoryHandle, deps)
    expect(outcome.ran).toBe(false)
  })

  it('ignores the schedule gates for a manual run but keeps the others', async () => {
    const deps = makeDeps()
    const offSettings = { ...dueSettings, cadence: 'off' as const }
    const manual = await runAutoBackup(offSettings, CORPUS, {} as DirectoryHandle, deps, {
      ignoreSchedule: true,
    })
    expect(manual.ran).toBe(true)
    expect((await runAutoBackup(offSettings, CORPUS, null, deps, { ignoreSchedule: true })).reason).toBe('no-directory')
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
})
