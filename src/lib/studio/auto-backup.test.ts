import { describe, it, expect } from 'vitest'
import {
  isBackupDue,
  backupFileName,
  rotationVictims,
  corpusSignature,
  isManagedArchiveName,
  reserveArchiveName,
  rebaselineForDestination,
  loadAutoBackupSettings,
  saveAutoBackupSettings,
  readLastBackupAt,
  writeLastBackupAt,
  AUTO_BACKUP_SETTINGS_KEY,
  LAST_BACKUP_AT_KEY,
  DEFAULT_AUTO_BACKUP_SETTINGS,
  SUGGESTED_AUTO_BACKUP_CADENCE,
  CORPUS_SIGNATURE_VERSION,
} from './auto-backup'

/** In-memory Storage standing in for the metadata envelope. */
const makeStorage = () => {
  const backing = new Map<string, string>()
  return {
    storage: {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    } as Storage,
    backing,
  }
}

describe('isBackupDue', () => {
  it('never runs when off', () => {
    expect(isBackupDue({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'off' }, Date.now())).toBe(false)
  })

  it('runs once when never run', () => {
    expect(isBackupDue({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'daily' }, 1_000)).toBe(true)
  })

  it('gates on the cadence interval', () => {
    const last = '2026-11-08T00:00:00.000Z'
    const weekLater = Date.parse('2026-11-15T00:00:00.001Z')
    const sixDays = Date.parse('2026-11-14T00:00:00.000Z')
    expect(
      isBackupDue({ cadence: 'weekly', keepLast: 4, lastRunAt: last, lastSignature: null }, weekLater),
    ).toBe(true)
    expect(
      isBackupDue({ cadence: 'weekly', keepLast: 4, lastRunAt: last, lastSignature: null }, sixDays),
    ).toBe(false)
  })

  it('treats an unparseable timestamp as due', () => {
    expect(
      isBackupDue({ cadence: 'daily', keepLast: 4, lastRunAt: 'garbage', lastSignature: null }, Date.now()),
    ).toBe(true)
  })
})

describe('backupFileName', () => {
  it('emits a sortable UTC stamp', () => {
    expect(backupFileName(new Date('2026-11-15T09:30:05Z'))).toBe('dks-backup-20261115-093005.json')
  })
})

describe('rotationVictims', () => {
  it('keeps the newest N archives', () => {
    expect(rotationVictims(['c', 'b', 'a'], 2)).toEqual(['a'])
    expect(rotationVictims(['c', 'b', 'a'], 5)).toEqual([])
  })

  it('excludes protected names from deletion and reserves their slot', () => {
    // The just-written archive keeps its slot, so keepLast-1 older files stay.
    expect(rotationVictims(['new', 'c', 'b', 'a'], 2, ['new'])).toEqual(['b', 'a'])
    // new + three others is exactly keepLast=4, so nothing is beyond budget.
    expect(rotationVictims(['new', 'c', 'b', 'a'], 4, ['new'])).toEqual([])
  })

  it('deletes nothing when the reservation fills the budget (keepLast=1)', () => {
    expect(rotationVictims(['new', 'c', 'b', 'a'], 1, ['new'])).toEqual([])
  })
})

describe('managed archive names', () => {
  it('matches generated names including -N disambiguators', () => {
    expect(isManagedArchiveName('dks-backup-20261204-110000.dksb')).toBe(true)
    expect(isManagedArchiveName('dks-backup-20261204-110000-1.dksb')).toBe(true)
  })

  it('rejects user-renamed copies and unrelated files', () => {
    expect(isManagedArchiveName('dks-backup-z.dksb')).toBe(false)
    expect(isManagedArchiveName('dks-backup-notes.dksb')).toBe(false)
    expect(isManagedArchiveName('dks-backup-20261204-110000.json')).toBe(false)
    expect(isManagedArchiveName('my-dks-backup-20261204-110000.dksb')).toBe(false)
    expect(isManagedArchiveName('dks-backup-20261204-110000.dksb.bak')).toBe(false)
  })
})

describe('reserveArchiveName', () => {
  it('keeps the plain stamp when it is free', () => {
    expect(reserveArchiveName('dks-backup-20261204-110000', [])).toBe('dks-backup-20261204-110000.dksb')
  })

  it('reserves the first free -N name on a same-second collision', () => {
    const base = 'dks-backup-20261204-110000'
    expect(reserveArchiveName(base, [`${base}.dksb`])).toBe(`${base}-1.dksb`)
    expect(reserveArchiveName(base, [`${base}.dksb`, `${base}-1.dksb`, `${base}-3.dksb`])).toBe(
      `${base}-2.dksb`,
    )
  })
})

describe('settings persistence', () => {
  it('round-trips settings through an injected storage and reports success', () => {
    const { storage, backing } = makeStorage()

    expect(loadAutoBackupSettings(storage)).toEqual(DEFAULT_AUTO_BACKUP_SETTINGS)
    expect(saveAutoBackupSettings({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'daily', keepLast: 7 }, storage)).toBe(true)
    expect(loadAutoBackupSettings(storage)).toEqual({
      ...DEFAULT_AUTO_BACKUP_SETTINGS,
      cadence: 'daily',
      keepLast: 7,
    })
    expect(backing.get(AUTO_BACKUP_SETTINGS_KEY)).toContain('"cadence":"daily"')
  })

  it('falls back to off when storage is missing, invalid, or throwing (#1334)', () => {
    const { storage } = makeStorage()
    expect(loadAutoBackupSettings(storage).cadence).toBe('off')

    const invalid = {
      getItem: () => 'not json',
      setItem: () => undefined,
      removeItem: () => undefined,
    } as unknown as Storage
    expect(loadAutoBackupSettings(invalid).cadence).toBe('off')

    const throwing = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => undefined,
    } as unknown as Storage
    expect(loadAutoBackupSettings(throwing).cadence).toBe('off')
    expect(saveAutoBackupSettings({ ...DEFAULT_AUTO_BACKUP_SETTINGS }, throwing)).toBe(false)
  })

  it('preserves a valid stored cadence and normalizes the destination field (#1331)', () => {
    const { storage, backing } = makeStorage()
    backing.set(
      AUTO_BACKUP_SETTINGS_KEY,
      JSON.stringify({ cadence: 'weekly', keepLast: 4, lastRunAt: '2026-12-01T00:00:00.000Z', lastSignature: 'v2:x' }),
    )
    const loaded = loadAutoBackupSettings(storage)
    expect(loaded.cadence).toBe('weekly')
    expect(loaded.lastRunDestination).toBeNull()

    expect(saveAutoBackupSettings({ ...loaded, lastRunDestination: 'Backups' }, storage)).toBe(true)
    expect(loadAutoBackupSettings(storage).lastRunDestination).toBe('Backups')
  })
})

describe('last-backup timestamp', () => {
  it('round-trips and reads absent as null', () => {
    const { storage, backing } = makeStorage()

    expect(readLastBackupAt(storage)).toBeNull()
    writeLastBackupAt(new Date('2026-12-04T10:00:00Z'), storage)
    expect(readLastBackupAt(storage)).toBe('2026-12-04T10:00:00.000Z')
    expect(backing.get(LAST_BACKUP_AT_KEY)).toBe('2026-12-04T10:00:00.000Z')
  })
})

describe('corpusSignature (v2)', () => {
  const baseCorpus = {
    entities: [
      { id: 'e1', updatedAt: '2026-12-04T10:00:00.000Z', content: 'original body' },
      { id: 'e2', updatedAt: '2026-12-03T09:00:00.000Z', content: 'second body' },
    ],
    claims: [{ id: 'c1', updatedAt: '2026-12-01T08:00:00.000Z', statement: 'claim' }],
    graph: { nodes: [{ id: 'e1' }], edges: [] },
    mindMap: { nodes: [], edges: [] },
    links: [{ id: 'l1', source: 'e1', target: 'e2' }],
    tags: [{ id: 't1', label: 'tag' }],
    graphViews: [{ id: 'v1', name: 'view' }],
    customEntityTypes: [],
    savedSearches: [
      {
        id: 's1',
        name: 'collection',
        query: 'ai',
        mode: 'lexical' as const,
        types: [],
        tags: [],
        claimStatus: [],
        minConfidence: 0,
        updatedWithinDays: 0,
        hasConflictsOnly: false,
        createdAt: '2026-12-01T08:00:00.000Z',
      },
    ],
  }

  it('carries the v2 prefix and is stable for an unchanged corpus', () => {
    const signature = corpusSignature(baseCorpus)
    expect(signature.startsWith(`${CORPUS_SIGNATURE_VERSION}:`)).toBe(true)
    expect(corpusSignature(baseCorpus)).toBe(signature)
  })

  it('never matches a legacy stored signature', () => {
    const legacy = '2:1:2026-12-04T10:00:00.000Z:abc:def'
    expect(corpusSignature(baseCorpus)).not.toBe(legacy)
  })

  it('re-arms on a same-timestamp record replacement (#1330)', () => {
    const replaced = {
      ...baseCorpus,
      entities: [{ ...baseCorpus.entities[0], content: 'rewritten body' }, ...baseCorpus.entities.slice(1)],
    }
    expect(corpusSignature(replaced)).not.toBe(corpusSignature(baseCorpus))
  })

  it('re-arms on an isolated change to each persisted component', () => {
    const base = corpusSignature(baseCorpus)
    const variants = [
      { ...baseCorpus, claims: [{ id: 'c1', updatedAt: '2026-12-01T08:00:00.000Z', statement: 'changed' }] },
      { ...baseCorpus, graph: { nodes: [{ id: 'e1' }], edges: [{ source: 'e1', target: 'e2' }] } },
      { ...baseCorpus, mindMap: { nodes: [{ id: 'n1' }], edges: [] } },
      { ...baseCorpus, links: [{ id: 'l1', source: 'e2', target: 'e1' }] },
      { ...baseCorpus, tags: [{ id: 't1', label: 'renamed' }] },
      { ...baseCorpus, graphViews: [{ id: 'v1', name: 'renamed view' }] },
      {
        ...baseCorpus,
        customEntityTypes: [{ id: 'source', label: 'Source', tone: 'sky' as const, fields: [] }],
      },
      {
        ...baseCorpus,
        savedSearches: baseCorpus.savedSearches.map((saved) => ({
          ...saved,
          name: 'renamed collection',
        })),
      },
    ]
    for (const variant of variants) {
      expect(corpusSignature(variant), JSON.stringify(variant)).not.toBe(base)
    }
  })

  it('covers an entity property change and tolerates missing components', () => {
    const base = corpusSignature({
      entities: [{ updatedAt: '2026-12-04T10:00:00.000Z', properties: { status: 'draft' } }],
      claims: [],
    })
    expect(
      corpusSignature({
        entities: [{ updatedAt: '2026-12-04T10:00:00.000Z', properties: { status: 'published' } }],
        claims: [],
      }),
    ).not.toBe(base)
    expect(corpusSignature({ entities: [], claims: [] })).toMatch(/^v2:/)
    expect(corpusSignature({ entities: [{}], claims: [], graph: undefined, mindMap: null })).toMatch(/^v2:/)
  })
})

describe('rebaselineForDestination', () => {
  const ranSettings = {
    ...DEFAULT_AUTO_BACKUP_SETTINGS,
    cadence: 'daily' as const,
    lastRunAt: '2026-12-01T00:00:00.000Z',
    lastSignature: 'v2:x',
    lastRunDestination: 'Folder A',
  }

  it('invalidates run state and persists it when the destination differs (#1331)', () => {
    const { storage, backing } = makeStorage()
    const next = rebaselineForDestination(ranSettings, 'Folder B', storage)
    expect(next.lastRunAt).toBeNull()
    expect(next.lastSignature).toBeNull()
    expect(next.lastRunDestination).toBe('Folder B')
    expect(JSON.parse(backing.get(AUTO_BACKUP_SETTINGS_KEY) ?? '{}')).toEqual(next)
  })

  it('keeps the stored state for the same destination', () => {
    const { storage } = makeStorage()
    expect(rebaselineForDestination(ranSettings, 'Folder A', storage)).toEqual(ranSettings)
  })
})

describe('suggested cadence', () => {
  it('stays weekly while the safe default is off (#1334)', () => {
    expect(SUGGESTED_AUTO_BACKUP_CADENCE).toBe('weekly')
    expect(DEFAULT_AUTO_BACKUP_SETTINGS.cadence).toBe('off')
  })
})
