import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createDraftReceipt, applyFetchOutcome, type ResearchReceipt } from '@/lib/ai/research-receipt'
import {
  deleteResearchReceipt,
  deleteResearchReceiptsForSession,
  getResearchReceipt,
  listResearchReceipts,
  RESEARCH_RECEIPTS_STORE,
  saveResearchReceipt,
} from './research-receipt-repository'
import { createSession, listSessions, deleteSession } from './ai-session-repository'
import { AI_SESSIONS_DB_NAME, closeAiSessionsDatabase } from './ai-session-idb'
import { AiSessionLockedError, AiSessionWriteBlockedError } from './ai-session-at-rest'
import { isAtRestEnvelope, createAtRestSalt } from './at-rest-crypto'
import {
  installAtRestSessionKey,
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from './at-rest-session'

/** Deletes the AI sessions database between tests for isolation. */
const resetDatabase = async (): Promise<void> => {
  closeAiSessionsDatabase()
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(AI_SESSIONS_DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

/** Installs a fresh corpus key and enables at-rest encryption (unlocked). */
const unlockWithFreshKey = async (): Promise<void> => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  installAtRestSessionKey(key, createAtRestSalt())
  setAtRestEncryptionEnabled(true)
}

/** Builds a stored-shape receipt for one fetched source. */
const makeReceipt = (overrides: Partial<ResearchReceipt> = {}): ResearchReceipt => {
  const draft = createDraftReceipt({
    query: 'what is a knowledge studio?',
    provider: 'openrouter',
    sessionId: 'session-1',
    turnId: 'turn-1',
    urls: ['https://example.com/a'],
    retainExcerpts: true,
    id: 'receipt-1',
    now: '2027-01-01T00:00:00.000Z',
  })
  const applied = applyFetchOutcome(
    draft,
    [{ url: 'https://example.com/a', title: 'A', content: 'Body of A', success: true }],
    '2027-01-01T00:00:01.000Z',
  )
  return { ...applied, ...overrides }
}

/** Reads the raw stored record, bypassing the repository's decoding. */
const readRawRecord = async (id: string): Promise<{ body: unknown } | undefined> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(AI_SESSIONS_DB_NAME)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(RESEARCH_RECEIPTS_STORE, 'readonly')
      const request = tx.objectStore(RESEARCH_RECEIPTS_STORE).get(id)
      request.onsuccess = () => {
        db.close()
        resolve(request.result as { body: unknown } | undefined)
      }
      request.onerror = () => reject(request.error)
    }
  })

describe('research-receipt-repository', () => {
  beforeEach(async () => {
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
    window.localStorage.clear()
    await resetDatabase()
  })

  afterEach(() => {
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
    window.localStorage.clear()
  })

  it('saves a receipt and reads it back unchanged', async () => {
    const receipt = makeReceipt()
    await saveResearchReceipt(receipt)
    await expect(getResearchReceipt(receipt.id)).resolves.toEqual(receipt)
  })

  it('survives a simulated reload (fresh module state, same database)', async () => {
    const receipt = makeReceipt()
    await saveResearchReceipt(receipt)
    closeAiSessionsDatabase()
    vi.resetModules()
    const reloaded = await import('./research-receipt-repository')
    const stored = await reloaded.getResearchReceipt(receipt.id)
    // Close the reloaded module's connection too, or it blocks the next delete.
    await reloaded.closeAiSessionsDatabase()
    expect(stored?.sources[0]).toMatchObject({ url: 'https://example.com/a', status: 'fetched' })
  })

  it('lists receipts newest first and filters by session', async () => {
    await saveResearchReceipt(makeReceipt({ id: 'old', createdAt: '2027-01-01T00:00:00.000Z' }))
    await saveResearchReceipt(makeReceipt({ id: 'new', createdAt: '2027-01-02T00:00:00.000Z' }))
    await saveResearchReceipt(
      makeReceipt({ id: 'ephemeral', sessionId: null, createdAt: '2026-12-31T00:00:00.000Z' }),
    )

    const all = await listResearchReceipts()
    expect(all.map((r) => r.id)).toEqual(['new', 'old', 'ephemeral'])
    const forSession = await listResearchReceipts({ sessionId: 'session-1' })
    expect(forSession.map((r) => r.id)).toEqual(['new', 'old'])
    const ephemeral = await listResearchReceipts({ sessionId: null })
    expect(ephemeral.map((r) => r.id)).toEqual(['ephemeral'])
  })

  it('deletes one receipt idempotently', async () => {
    const receipt = makeReceipt()
    await saveResearchReceipt(receipt)
    await deleteResearchReceipt(receipt.id)
    await deleteResearchReceipt(receipt.id)
    await expect(getResearchReceipt(receipt.id)).resolves.toBeNull()
  })

  it('deletes every receipt of a session', async () => {
    await saveResearchReceipt(makeReceipt({ id: 'a' }))
    await saveResearchReceipt(makeReceipt({ id: 'b' }))
    await saveResearchReceipt(makeReceipt({ id: 'other', sessionId: 'session-2' }))
    await deleteResearchReceiptsForSession('session-1')
    const remaining = await listResearchReceipts()
    expect(remaining.map((r) => r.id)).toEqual(['other'])
  })

  it('deleting a durable session removes its receipts', async () => {
    const descriptor = await createSession('Research thread')
    await saveResearchReceipt(makeReceipt({ id: 'a', sessionId: descriptor.id }))
    await deleteSession(descriptor.id)
    await expect(listResearchReceipts({ sessionId: descriptor.id })).resolves.toEqual([])
    await expect(listSessions()).resolves.toEqual([])
  })

  it('rejects an invalid receipt before writing anything', async () => {
    const invalid = { ...makeReceipt(), schemaVersion: 99 }
    await expect(saveResearchReceipt(invalid as ResearchReceipt)).rejects.toThrow(/schema version/i)
    await expect(listResearchReceipts()).resolves.toEqual([])
  })

  it('skips a corrupt stored record and reports it, keeping healthy records', async () => {
    const receipt = makeReceipt({ id: 'healthy' })
    await saveResearchReceipt(receipt)
    // Write a record whose body does not match the schema.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(AI_SESSIONS_DB_NAME)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction(RESEARCH_RECEIPTS_STORE, 'readwrite')
        tx.objectStore(RESEARCH_RECEIPTS_STORE).put({
          id: 'corrupt',
          sessionId: 'session-1',
          createdAt: '2027-01-01T00:00:00.000Z',
          updatedAt: '2027-01-01T00:00:00.000Z',
          body: { nope: true },
        })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
    })

    const listed = await listResearchReceipts({ sessionId: 'session-1' })
    expect(listed.map((r) => r.id)).toEqual(['healthy'])
    await expect(getResearchReceipt('corrupt')).rejects.toThrow(/not a valid research receipt/)
  })

  it('encrypts the receipt body when a corpus key is held', async () => {
    await unlockWithFreshKey()
    const receipt = makeReceipt()
    await saveResearchReceipt(receipt)

    const raw = await readRawRecord(receipt.id)
    expect(isAtRestEnvelope(raw?.body)).toBe(true)
    await expect(getResearchReceipt(receipt.id)).resolves.toEqual(receipt)
  })

  it('fails closed while the workspace is encrypted and locked', async () => {
    await unlockWithFreshKey()
    const receipt = makeReceipt()
    await saveResearchReceipt(receipt)

    lockAtRestSession()
    await expect(getResearchReceipt(receipt.id)).rejects.toThrow(AiSessionLockedError)
    await expect(saveResearchReceipt(makeReceipt({ id: 'later' }))).rejects.toThrow(
      AiSessionWriteBlockedError,
    )
  })

  it('upgrades a version-1 database additively, keeping existing sessions', async () => {
    // Create the pre-#1459 shape by hand: version 1 with sessions + drafts only.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(AI_SESSIONS_DB_NAME, 1)
      open.onupgradeneeded = () => {
        const db = open.result
        db.createObjectStore('sessions', { keyPath: 'descriptor.id' })
        db.createObjectStore('drafts', { keyPath: 'sessionId' })
      }
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('sessions', 'readwrite')
        tx.objectStore('sessions').put({
          descriptor: {
            id: 'legacy-session',
            title: 'Legacy',
            createdAt: '2027-01-01T00:00:00.000Z',
            updatedAt: '2027-01-01T00:00:00.000Z',
            turnCount: 0,
            schemaVersion: 1,
          },
          turns: [],
        })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
      open.onerror = () => reject(open.error)
    })

    await saveResearchReceipt(makeReceipt({ id: 'after-upgrade', sessionId: 'legacy-session' }))

    await expect(listSessions()).resolves.toMatchObject([{ id: 'legacy-session', title: 'Legacy' }])
    await expect(listResearchReceipts({ sessionId: 'legacy-session' })).resolves.toMatchObject([
      { id: 'after-upgrade' },
    ])
  })
})
