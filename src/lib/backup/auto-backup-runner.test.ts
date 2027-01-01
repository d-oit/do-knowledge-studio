import { describe, it, expect, vi } from 'vitest'
import {
  runAutoBackup,
  defaultAutoBackupDeps,
  stagingFileName,
  type AutoBackupCorpus,
  type AutoBackupDeps,
  type AutoBackupOutcome,
} from './auto-backup-runner'
import {
  corpusSignature,
  isBackupDue,
  isManagedArchiveName,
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
  let runSeq = 0
  const rawArchive = '{"format":"do-knowledge-studio-backup"}'
  return {
    now: () => new Date('2026-12-04T11:00:00Z'),
    isDue: isBackupDue,
    buildArchive: vi.fn(async () => rawArchive),
    listArchives: vi.fn(async () =>
      [...existingNewestFirst, ...written]
        .filter(isManagedArchiveName)
        .sort()
        .reverse(),
    ),
    writeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => void written.push(name)),
    // Read-back returns the same raw content the build produced (#1455).
    readArchive: vi.fn(async () => rawArchive),
    // Default mock: verification passes. Tests override to simulate failure.
    verifyArchive: vi.fn(async () => ({ ok: true })),
    removeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => void removed.push(name)),
    newRunId: () => `run-${++runSeq}`,
    written,
    removed,
  }
}

/** One-entity corpus for a distinct archive identity. */
const entityCorpus = (id: string): AutoBackupCorpus =>
  ({
    ...CORPUS,
    entities: [{ id, updatedAt: '2026-12-04T10:00:00.000Z', content: `body ${id}` }],
  }) as unknown as AutoBackupCorpus

/** Resolvable gate used to pause an in-flight write. */
const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** In-memory archive folder for coordination tests (#1506). */
const makeFileDeps = (initial: Record<string, string> = {}) => {
  const files = new Map<string, string>(Object.entries(initial))
  let runSeq = 0
  const deps: AutoBackupDeps = {
    now: () => new Date('1970-01-01T00:00:00.000Z'),
    isDue: isBackupDue,
    buildArchive: vi.fn(async (corpus: AutoBackupCorpus) => {
      const first = (corpus as unknown as { entities: { id: string }[] }).entities[0]
      return `archive:${first?.id ?? 'empty'}`
    }),
    listArchives: vi.fn(async () =>
      [...files.keys()].filter(isManagedArchiveName).sort().reverse(),
    ),
    writeArchive: vi.fn(async (_dir: DirectoryHandle, name: string, raw: string) => {
      files.set(name, raw)
    }),
    readArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => {
      const value = files.get(name)
      if (value === undefined) throw new Error(`missing ${name}`)
      return value
    }),
    verifyArchive: vi.fn(async (raw: string) => ({ ok: raw.startsWith('archive:') })),
    removeArchive: vi.fn(async (_dir: DirectoryHandle, name: string) => {
      files.delete(name)
    }),
    isSameEntry: async (a: DirectoryHandle, b: DirectoryHandle) =>
      a === b || a.name === b.name,
    newRunId: () => `run-${++runSeq}`,
  }
  return { deps, files }
}

/** Pauses the first archive write until the test releases it (#1506). */
const pauseFirstWrite = (deps: AutoBackupDeps) => {
  const firstWriteStarted = deferred()
  const releaseFirstWrite = deferred()
  let pauseOnce = true
  const realWrite = deps.writeArchive
  const writeSpy = vi.fn(async (dir: DirectoryHandle, name: string, raw: string) => {
    if (pauseOnce) {
      pauseOnce = false
      firstWriteStarted.resolve()
      await releaseFirstWrite.promise
    }
    await realWrite(dir, name, raw)
  })
  deps.writeArchive = writeSpy
  return { firstWriteStarted, releaseFirstWrite, writeSpy }
}

describe('runAutoBackup', () => {
  it('writes the verified archive with a sortable name', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)

    expect(outcome.ran).toBe(true)
    expect(outcome.fileName).toBe('dks-backup-20261204-110000.dksb')
    // Staged write first, then promotion to the final managed name (#1455 PR 4).
    expect(deps.written).toEqual([
      stagingFileName('dks-backup-20261204-110000.dksb', 'run-1'),
      'dks-backup-20261204-110000.dksb',
    ])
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
    // Staging + final promotion (#1455 PR 4).
    expect(deps.written).toHaveLength(2)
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
    // Staging + final promotion (#1455 PR 4).
    expect(deps.written).toHaveLength(2)
  })

  it('rotates beyond keepLast, newest first, protecting the just-written file', async () => {
    const deps = makeDeps([
      'dks-backup-20261203-090000.dksb',
      'dks-backup-20261202-090000.dksb',
      'dks-backup-20261201-090000.dksb',
    ])
    await runAutoBackup({ ...dueSettings, keepLast: 2 }, CORPUS, makeDir(), deps)
    // The new file occupies one slot, so only one older archive is kept.
    // Filter to managed names: the staging cleanup is also in `removed`
    // (#1455 PR 4) but is not a rotation victim.
    const rotationVictims = deps.removed.filter(isManagedArchiveName)
    expect(rotationVictims).toEqual([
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
    // Only the staging cleanup is removed; no rotation victims (#1455 PR 4).
    const rotationVictims = deps.removed.filter(isManagedArchiveName)
    expect(rotationVictims).toEqual([])
  })

  it('never deletes the just-written file after clock rollback (#1329)', async () => {
    const deps = makeDeps(['dks-backup-20261204-110000.dksb'])
    deps.now = () => new Date('2026-12-01T11:00:00Z')
    const rolledBack = { ...dueSettings, keepLast: 2, lastRunAt: '2026-11-20T00:00:00.000Z' }
    const outcome = await runAutoBackup(rolledBack, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    // Staging + final promotion (#1455 PR 4).
    expect(deps.written).toEqual([
      stagingFileName('dks-backup-20261201-110000.dksb', 'run-1'),
      'dks-backup-20261201-110000.dksb',
    ])
    // The older-stamped new file must survive the rotation pass.
    expect(deps.removed).toEqual([
      stagingFileName('dks-backup-20261201-110000.dksb', 'run-1'),
    ])
  })

  it('reserves a fresh -N name instead of truncating on a same-second collision (#1329)', async () => {
    const deps = makeDeps(['dks-backup-20261204-110000.dksb'])
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    // Staging + final promotion (#1455 PR 4).
    expect(deps.written).toEqual([
      stagingFileName('dks-backup-20261204-110000-1.dksb', 'run-1'),
      'dks-backup-20261204-110000-1.dksb',
    ])
    // Only the staging file is removed after promotion.
    expect(deps.removed).toEqual([
      stagingFileName('dks-backup-20261204-110000-1.dksb', 'run-1'),
    ])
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

  it('reads back and verifies both the staged and promoted files before success (#1455 PR 4)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    // Once for the staging file, once for the promoted final file.
    expect(deps.readArchive).toHaveBeenCalledTimes(2)
    expect(deps.verifyArchive).toHaveBeenCalledTimes(2)
  })

  it('cleans up both files when the promoted file fails verification (#1455 PR 4 review)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    let verifyCount = 0
    deps.verifyArchive = vi.fn(async () => {
      verifyCount += 1
      // Staging verification passes; promoted verification fails.
      return verifyCount === 1 ? { ok: true } : { ok: false, errors: ['promoted corrupt'] }
    })
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    // Both the corrupt final file and the staging file are removed.
    expect(deps.removed).toContain(outcome.fileName)
    expect(deps.removed).toContain(stagingFileName(outcome.fileName!, 'run-1'))
    // The pre-existing valid archive is NOT touched.
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
  })

  it('cleans up both files when the promoted file read-back fails (#1455 PR 4 review)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    let readCount = 0
    deps.readArchive = vi.fn(async () => {
      readCount += 1
      // Staging read succeeds; promoted read fails.
      if (readCount === 2) throw new Error('promoted file disappeared')
      return '{"format":"do-knowledge-studio-backup"}'
    })
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    expect(deps.removed).toContain(outcome.fileName)
    expect(deps.removed).toContain(stagingFileName(outcome.fileName!, 'run-1'))
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
  })

  // #1455 PR 4: staged temp-file → verified promotion. Unverified content
  // must never exist at a managed archive name, even transiently.

  it('never writes unverified content to the final managed name on verification failure (#1455 PR 4)', async () => {
    const deps = makeDeps()
    deps.verifyArchive = vi.fn(async () => ({ ok: false, errors: ['corrupt'] }))
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    // The final managed name must NEVER have been written.
    expect(deps.written).not.toContain(outcome.fileName)
    // Only the staging file was written and then removed.
    const staging = stagingFileName(outcome.fileName!, 'run-1')
    expect(deps.written).toEqual([staging])
    expect(deps.removed).toEqual([staging])
  })

  it('never writes to the final managed name on staging read-back failure (#1455 PR 4)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    deps.readArchive = vi.fn(async () => {
      throw new Error('file disappeared after write')
    })
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(deps.written).not.toContain(outcome.fileName)
    const staging = stagingFileName(outcome.fileName!, 'run-1')
    expect(deps.written).toEqual([staging])
    expect(deps.removed).toEqual([staging])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
  })

  it('stages first, then promotes verified content to the final name (#1455 PR 4)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
    const staging = stagingFileName(outcome.fileName!, 'run-1')
    // Write order: staging first, then the final managed name.
    expect(deps.written).toEqual([staging, outcome.fileName])
    // Staging file is cleaned up after promotion.
    expect(deps.removed).toEqual([staging])
  })

  it('cleans up both staging and final names when the promotion write fails (#1455 PR 4)', async () => {
    const deps = makeDeps()
    let writeCount = 0
    const originalWrite = deps.writeArchive
    deps.writeArchive = vi.fn(async (dir: DirectoryHandle, name: string, raw: string) => {
      writeCount += 1
      if (writeCount === 2) throw new Error('disk full during promotion')
      return originalWrite(dir, name, raw)
    })
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    const staging = stagingFileName(outcome.fileName!, 'run-1')
    // Both the staging file and any partial final file are cleaned up.
    expect(deps.removed).toContain(staging)
    expect(deps.removed).toContain(outcome.fileName)
  })

  it('skips with plaintext-not-approved when at-rest is on and not acknowledged (#1455 PR 5)', async () => {
    const deps = makeDeps()
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps, {
      requirePlaintextAck: true,
    })
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('plaintext-not-approved')
    expect(deps.buildArchive).not.toHaveBeenCalled()
    expect(deps.written).toHaveLength(0)
  })

  it('runs when plaintext is acknowledged and at-rest requires it (#1455 PR 5)', async () => {
    const deps = makeDeps()
    const acknowledged = { ...dueSettings, plaintextAcknowledged: true }
    const outcome = await runAutoBackup(acknowledged, CORPUS, makeDir(), deps, {
      requirePlaintextAck: true,
    })
    expect(outcome.ran).toBe(true)
  })

  it('runs without acknowledgment when at-rest does not require it (#1455 PR 5)', async () => {
    const deps = makeDeps()
    // requirePlaintextAck not set (workspace encryption off).
    const outcome = await runAutoBackup(dueSettings, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(true)
  })

  it('staging name never matches the managed archive pattern (#1455 PR 4)', () => {
    expect(isManagedArchiveName(stagingFileName('dks-backup-20261204-110000.dksb', 'run-1'))).toBe(false)
  })

  it('reports verification-failed and removes only the staging file on read-back failure (#1455 PR 4)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    deps.readArchive = vi.fn(async () => {
      throw new Error('file disappeared after write')
    })
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    // Only the staging file is removed; the pre-existing valid archive and
    // the (never-written) final name are NOT touched.
    expect(deps.removed).toEqual([stagingFileName(outcome.fileName!, 'run-1')])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
    expect(deps.removed).not.toContain(outcome.fileName)
  })

  it('reports verification-failed and removes only the staging file when verification rejects (#1455 PR 4)', async () => {
    const deps = makeDeps(['dks-backup-20261203-090000.dksb'])
    deps.verifyArchive = vi.fn(async () => ({
      ok: false,
      errors: ['digest mismatch'],
    }))
    const outcome = await runAutoBackup({ ...dueSettings, keepLast: 1 }, CORPUS, makeDir(), deps)
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    expect(deps.removed).toEqual([stagingFileName(outcome.fileName!, 'run-1')])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
  })

  it('does not advance rotation when the staged archive is corrupt (#1455 PR 4)', async () => {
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
    // Only the staging file is removed; both pre-existing archives survive.
    expect(deps.removed).toEqual([stagingFileName(outcome.fileName!, 'run-1')])
    expect(deps.removed).not.toContain('dks-backup-20261203-090000.dksb')
    expect(deps.removed).not.toContain('dks-backup-20261202-090000.dksb')
  })

  it('still reports verification-failed when removing the staging file also fails (#1455 PR 4)', async () => {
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

  // #1506: scheduled and manual runs share one exclusive section from name
  // reservation through promotion, rotation, and settings advancement.

  it('serializes overlapping runs with a frozen clock so each writes its own bytes (#1506)', async () => {
    const { deps, files } = makeFileDeps()
    const { firstWriteStarted, releaseFirstWrite, writeSpy } = pauseFirstWrite(deps)
    const settings: AutoBackupSettings = { ...dueSettings, lastRunAt: null }
    const first = runAutoBackup(settings, entityCorpus('A'), makeDir(), deps)
    await firstWriteStarted.promise
    const second = runAutoBackup(settings, entityCorpus('B'), makeDir(), deps)
    // The second call queues on the shared lock and writes nothing yet.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(writeSpy).toHaveBeenCalledTimes(1)
    releaseFirstWrite.resolve()
    const [firstOutcome, secondOutcome] = await Promise.all([first, second])
    expect(firstOutcome.ran).toBe(true)
    expect(secondOutcome.ran).toBe(true)
    expect(firstOutcome.fileName).toBe('dks-backup-19700101-000000.dksb')
    expect(secondOutcome.fileName).toBe('dks-backup-19700101-000000-1.dksb')
    expect(files.get(firstOutcome.fileName ?? '')).toBe('archive:A')
    expect(files.get(secondOutcome.fileName ?? '')).toBe('archive:B')
    const stagedNames = writeSpy.mock.calls
      .map((call) => call[1])
      .filter((name) => name.includes('.dks-staging-'))
    expect(stagedNames).toEqual([
      stagingFileName(firstOutcome.fileName ?? '', 'run-1'),
      stagingFileName(secondOutcome.fileName ?? '', 'run-2'),
    ])
    expect([...files.keys()].filter(isManagedArchiveName).sort()).toEqual([
      'dks-backup-19700101-000000-1.dksb',
      'dks-backup-19700101-000000.dksb',
    ])
  })

  it('rejects a valid but different read-back, keeps the prior archive, and releases the lock (#1506)', async () => {
    const previousName = 'dks-backup-19691231-000000.dksb'
    const { deps, files } = makeFileDeps({ [previousName]: 'archive:previous' })
    const originalRead = deps.readArchive
    deps.readArchive = vi.fn(async (dir: DirectoryHandle, name: string) => {
      if (name.includes('.dks-staging-')) return 'archive:other-valid'
      return originalRead(dir, name)
    })
    const onSuccess = vi.fn()
    const outcome = await runAutoBackup(
      { ...dueSettings, lastRunAt: null },
      entityCorpus('A'),
      makeDir(),
      deps,
      { onSuccess },
    )
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(outcome.verificationFailed).toBe(true)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(files.get(previousName)).toBe('archive:previous')
    expect([...files.keys()].filter(isManagedArchiveName)).toEqual([previousName])
    expect([...files.keys()].some((name) => name.includes('.dks-staging-'))).toBe(false)

    // Lock released after verification failure: the next run succeeds.
    deps.readArchive = originalRead
    const next = await runAutoBackup(
      { ...dueSettings, lastRunAt: null },
      entityCorpus('B'),
      makeDir(),
      deps,
      { onSuccess },
    )
    expect(next.ran).toBe(true)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(files.get(next.fileName ?? '')).toBe('archive:B')
  })

  it('does not delete a final file whose content belongs to another writer (#1506)', async () => {
    const { deps, files } = makeFileDeps()
    const originalRead = deps.readArchive
    deps.readArchive = vi.fn(async (dir: DirectoryHandle, name: string) => {
      if (isManagedArchiveName(name)) return 'archive:other-run'
      return originalRead(dir, name)
    })
    const removeSpy = vi.fn(async (_dir: DirectoryHandle, name: string) => {
      files.delete(name)
    })
    deps.removeArchive = removeSpy
    const onSuccess = vi.fn()
    const outcome = await runAutoBackup(
      { ...dueSettings, lastRunAt: null },
      entityCorpus('A'),
      makeDir(),
      deps,
      { onSuccess },
    )
    expect(outcome.ran).toBe(false)
    expect(outcome.reason).toBe('verification-failed')
    expect(onSuccess).not.toHaveBeenCalled()
    const fileName = outcome.fileName ?? ''
    expect(files.get(fileName)).toBe('archive:A')
    expect(removeSpy.mock.calls.map((call) => call[1])).not.toContain(fileName)
  })

  it('leaves the previous archive and run state intact when a write fails and releases the lock (#1506)', async () => {
    const previousName = 'dks-backup-19691231-000000.dksb'
    const { deps, files } = makeFileDeps({ [previousName]: 'archive:previous' })
    const settings: AutoBackupSettings = { ...dueSettings, lastRunAt: null }
    const onSuccess = vi.fn()
    const realWrite = deps.writeArchive
    deps.writeArchive = vi.fn(async () => {
      throw new Error('disk full')
    })
    const failed = await runAutoBackup(settings, entityCorpus('A'), makeDir(), deps, { onSuccess })
    expect(failed.ran).toBe(false)
    expect(failed.reason).toBeUndefined()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(settings.lastSignature).toBeNull()
    expect(files.get(previousName)).toBe('archive:previous')
    expect([...files.keys()].filter(isManagedArchiveName)).toEqual([previousName])

    // Lock released after the failed write: the next run succeeds.
    deps.writeArchive = realWrite
    const next = await runAutoBackup(settings, entityCorpus('B'), makeDir(), deps, { onSuccess })
    expect(next.ran).toBe(true)
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it('serializes scheduled and manual runs, advances settings inside the lock, and keeps both archives (#1506)', async () => {
    const { deps, files } = makeFileDeps({
      'dks-backup-19691230-000000.dksb': 'archive:old-1',
      'dks-backup-19691231-000000.dksb': 'archive:old-2',
    })
    let settings: AutoBackupSettings = { ...dueSettings, lastRunAt: null, keepLast: 2 }
    const commit = (outcome: AutoBackupOutcome): void => {
      settings = {
        ...settings,
        lastRunAt: '1970-01-01T00:00:00.000Z',
        lastSignature: outcome.signature ?? null,
        lastRunDestination: outcome.destination ?? null,
      }
    }
    const { firstWriteStarted, releaseFirstWrite } = pauseFirstWrite(deps)
    const scheduled = runAutoBackup(settings, entityCorpus('S'), makeDir(), deps, {
      getCurrentDirectory: async () => makeDir(),
      getLatestSettings: () => settings,
      onSuccess: commit,
    })
    await firstWriteStarted.promise
    const manual = runAutoBackup(settings, entityCorpus('M'), makeDir(), deps, {
      ignoreSchedule: true,
      ignoreUnchanged: true,
      getCurrentDirectory: async () => makeDir(),
      getLatestSettings: () => settings,
      onSuccess: commit,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    releaseFirstWrite.resolve()
    const [scheduledOutcome, manualOutcome] = await Promise.all([scheduled, manual])
    expect(scheduledOutcome.ran).toBe(true)
    expect(manualOutcome.ran).toBe(true)
    expect(files.get(scheduledOutcome.fileName ?? '')).toBe('archive:S')
    expect(files.get(manualOutcome.fileName ?? '')).toBe('archive:M')
    const managed = [...files.keys()].filter(isManagedArchiveName).sort()
    expect(managed).toHaveLength(2)
    expect(managed).toContain(scheduledOutcome.fileName)
    expect(managed).toContain(manualOutcome.fileName)
    expect(settings.lastSignature).toBe(manualOutcome.signature)
    expect(settings.lastRunDestination).toBe('Backups')
  })

  it('queued scheduled run reads settings committed by a manual run and skips (#1506)', async () => {
    const { deps, files } = makeFileDeps()
    let settings: AutoBackupSettings = { ...dueSettings, lastRunAt: null }
    const commit = (outcome: AutoBackupOutcome): void => {
      settings = {
        ...settings,
        lastRunAt: '1970-01-01T00:00:00.000Z',
        lastSignature: outcome.signature ?? null,
        lastRunDestination: outcome.destination ?? null,
      }
    }
    const { firstWriteStarted, releaseFirstWrite } = pauseFirstWrite(deps)
    const manual = runAutoBackup(settings, entityCorpus('A'), makeDir(), deps, {
      ignoreSchedule: true,
      ignoreUnchanged: true,
      getLatestSettings: () => settings,
      onSuccess: commit,
    })
    await firstWriteStarted.promise
    const scheduled = runAutoBackup(settings, entityCorpus('A'), makeDir(), deps, {
      getCurrentDirectory: async () => makeDir(),
      getLatestSettings: () => settings,
      onSuccess: commit,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    releaseFirstWrite.resolve()
    const [manualOutcome, scheduledOutcome] = await Promise.all([manual, scheduled])
    expect(manualOutcome.ran).toBe(true)
    expect(scheduledOutcome.ran).toBe(false)
    expect(scheduledOutcome.reason).toBe('not-due')
    expect([...files.keys()].filter(isManagedArchiveName)).toEqual([manualOutcome.fileName])
  })

  it('aborts a queued run when the destination disconnects before it gets the lock (#1506)', async () => {
    const { deps, files } = makeFileDeps()
    const { firstWriteStarted, releaseFirstWrite } = pauseFirstWrite(deps)
    const settings: AutoBackupSettings = { ...dueSettings, lastRunAt: null }
    const first = runAutoBackup(settings, entityCorpus('A'), makeDir(), deps)
    await firstWriteStarted.promise
    let connected = true
    const queuedSuccess = vi.fn()
    const queued = runAutoBackup(settings, entityCorpus('B'), makeDir(), deps, {
      ignoreSchedule: true,
      ignoreUnchanged: true,
      getCurrentDirectory: async () => (connected ? makeDir() : null),
      onSuccess: queuedSuccess,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    connected = false
    releaseFirstWrite.resolve()
    const [firstOutcome, queuedOutcome] = await Promise.all([first, queued])
    expect(firstOutcome.ran).toBe(true)
    expect(queuedOutcome).toEqual({ ran: false, reason: 'no-directory' })
    expect(queuedSuccess).not.toHaveBeenCalled()
    expect([...files.keys()].filter(isManagedArchiveName)).toEqual([firstOutcome.fileName])

    // Lock released: after reconnect a later run succeeds.
    connected = true
    const next = await runAutoBackup(settings, entityCorpus('C'), makeDir(), deps, {
      ignoreSchedule: true,
      ignoreUnchanged: true,
      getCurrentDirectory: async () => (connected ? makeDir() : null),
    })
    expect(next.ran).toBe(true)
    expect(files.get(next.fileName ?? '')).toBe('archive:C')
  })

  it('aborts a queued run when a different destination is connected (#1506)', async () => {
    const { deps, files } = makeFileDeps()
    const onSuccess = vi.fn()
    const outcome = await runAutoBackup(
      { ...dueSettings, lastRunAt: null },
      entityCorpus('A'),
      makeDir('Backups'),
      deps,
      {
        ignoreSchedule: true,
        ignoreUnchanged: true,
        getCurrentDirectory: async () => makeDir('Other'),
        onSuccess,
      },
    )
    expect(outcome).toEqual({ ran: false, reason: 'destination-changed' })
    expect(onSuccess).not.toHaveBeenCalled()
    expect([...files.keys()]).toHaveLength(0)
  })

  it('fails closed when same-named folder identity cannot be confirmed (#1506)', async () => {
    const { deps, files } = makeFileDeps()
    deps.isSameEntry = async () => false
    const outcome = await runAutoBackup(
      { ...dueSettings, lastRunAt: null },
      entityCorpus('A'),
      makeDir('Backups'),
      deps,
      {
        ignoreSchedule: true,
        ignoreUnchanged: true,
        getCurrentDirectory: async () => makeDir('Backups'),
      },
    )
    expect(outcome).toEqual({ ran: false, reason: 'destination-changed' })
    expect([...files.keys()]).toHaveLength(0)
  })

  it('re-checks readiness after waiting for the lock (#1506)', async () => {
    const { deps } = makeFileDeps()
    const { firstWriteStarted, releaseFirstWrite } = pauseFirstWrite(deps)
    const settings: AutoBackupSettings = { ...dueSettings, lastRunAt: null }
    const first = runAutoBackup(settings, entityCorpus('A'), makeDir(), deps)
    await firstWriteStarted.promise
    let ready = true
    const queued = runAutoBackup(settings, entityCorpus('B'), makeDir(), deps, {
      ignoreSchedule: true,
      ignoreUnchanged: true,
      isReady: () => ready,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    ready = false
    releaseFirstWrite.resolve()
    const [firstOutcome, queuedOutcome] = await Promise.all([first, queued])
    expect(firstOutcome.ran).toBe(true)
    expect(queuedOutcome).toEqual({ ran: false, reason: 'not-ready' })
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
