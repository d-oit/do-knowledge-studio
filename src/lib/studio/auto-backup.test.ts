import { describe, it, expect } from 'vitest'
import {
  isBackupDue,
  backupFileName,
  rotationVictims,
  corpusSignature,
  loadAutoBackupSettings,
  saveAutoBackupSettings,
  readLastBackupAt,
  writeLastBackupAt,
  AUTO_BACKUP_SETTINGS_KEY,
  LAST_BACKUP_AT_KEY,
  DEFAULT_AUTO_BACKUP_SETTINGS,
} from './auto-backup'

describe('isBackupDue', () => {
  it('never runs when off', () => {
    expect(isBackupDue({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'off' }, Date.now())).toBe(false)
  })

  it('runs once when never run', () => {
    expect(isBackupDue({ ...DEFAULT_AUTO_BACKUP_SETTINGS }, 1_000)).toBe(true)
  })

  it('gates on the cadence interval', () => {
    const last = '2026-11-08T00:00:00.000Z'
    const weekLater = Date.parse('2026-11-15T00:00:00.001Z')
    const sixDays = Date.parse('2026-11-14T00:00:00.000Z')
    expect(isBackupDue({ cadence: 'weekly', keepLast: 4, lastRunAt: last, lastSignature: null }, weekLater)).toBe(true)
    expect(isBackupDue({ cadence: 'weekly', keepLast: 4, lastRunAt: last, lastSignature: null }, sixDays)).toBe(false)
  })

  it('treats an unparseable timestamp as due', () => {
    expect(isBackupDue({ cadence: 'daily', keepLast: 4, lastRunAt: 'garbage', lastSignature: null }, Date.now())).toBe(true)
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
})

describe('settings persistence', () => {
  it('round-trips settings through an injected storage', () => {
    const backing = new Map<string, string>()
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    } as Storage

    expect(loadAutoBackupSettings(storage)).toEqual(DEFAULT_AUTO_BACKUP_SETTINGS)
    saveAutoBackupSettings({ ...DEFAULT_AUTO_BACKUP_SETTINGS, cadence: 'daily', keepLast: 7 }, storage)
    expect(loadAutoBackupSettings(storage)).toEqual({
      ...DEFAULT_AUTO_BACKUP_SETTINGS,
      cadence: 'daily',
      keepLast: 7,
    })
    expect(backing.get(AUTO_BACKUP_SETTINGS_KEY)).toContain('"cadence":"daily"')
  })

  it('falls back to defaults on invalid stored JSON or schema', () => {
    const storage = {
      getItem: () => 'not json',
      setItem: () => undefined,
      removeItem: () => undefined,
    } as unknown as Storage
    expect(loadAutoBackupSettings(storage)).toEqual(DEFAULT_AUTO_BACKUP_SETTINGS)
  })
})

describe('last-backup timestamp', () => {
  it('round-trips and reads absent as null', () => {
    const backing = new Map<string, string>()
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    } as Storage

    expect(readLastBackupAt(storage)).toBeNull()
    writeLastBackupAt(new Date('2026-12-04T10:00:00Z'), storage)
    expect(readLastBackupAt(storage)).toBe('2026-12-04T10:00:00.000Z')
    expect(backing.get(LAST_BACKUP_AT_KEY)).toBe('2026-12-04T10:00:00.000Z')
  })
})

describe('corpusSignature', () => {
  it('is stable for an unchanged corpus and changes on any write', () => {
    const corpus = {
      entities: [{ updatedAt: '2026-12-04T10:00:00.000Z' }, { updatedAt: '2026-12-03T09:00:00.000Z' }],
      claims: [{ updatedAt: '2026-12-01T08:00:00.000Z' }],
    }
    expect(corpusSignature(corpus)).toMatch(/^2:1:2026-12-04T10:00:00\.000Z:[0-9a-z]+:[0-9a-z]+$/)
    expect(corpusSignature({ ...corpus, claims: [] })).not.toBe(corpusSignature(corpus))
  })

  it('handles rows without updatedAt and an empty corpus', () => {
    expect(corpusSignature({ entities: [{}], claims: [] })).toMatch(/^1:0:none:[0-9a-z]+:[0-9a-z]+$/)
    expect(corpusSignature({ entities: [], claims: [] })).toMatch(/^0:0:none:[0-9a-z]+:[0-9a-z]+$/)
  })

  it('re-arms when custom types change even if no entity was touched', () => {
    const corpus = { entities: [{ updatedAt: '2026-12-04T10:00:00.000Z' }], claims: [] }
    const base = corpusSignature(corpus)
    expect(
      corpusSignature({
        ...corpus,
        customEntityTypes: [{ id: 'source', label: 'Source', tone: 'sky', fields: [] }],
      }),
    ).not.toBe(base)
  })

  it('re-arms when an entity property value changes', () => {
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
  })

  it('distinguishes property maps that naive joining would conflate', () => {
    // `a=x,b=y` joined from `{ a: 'x,b=y' }` collides with `{ a: 'x', b: 'y' }`.
    const left = corpusSignature({ entities: [{ properties: { a: 'x,b=y' } }], claims: [] })
    const right = corpusSignature({ entities: [{ properties: { a: 'x', b: 'y' } }], claims: [] })
    expect(left).not.toBe(right)
  })
})
