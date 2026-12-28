import '@/test/fake-idb'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  createSession,
  listSessions,
  getSession,
  renameSession,
  deleteSession,
  addTurn,
  setTurns,
  saveDraft,
  getDraft,
  deleteDraft,
} from './ai-session-repository'
import { AI_SESSION_SCHEMA_VERSION, type AiTurn } from './ai-session-types'
import { isAtRestEnvelope, createAtRestSalt } from './at-rest-crypto'
import {
  installAtRestSessionKey,
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from './at-rest-session'
import { AiSessionLockedError, AiSessionWriteBlockedError } from './ai-session-at-rest'

/** Deletes the AI sessions database between tests for isolation. */
const resetDatabase = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('dks-ai-sessions')
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

const makeTurn = (overrides: Partial<AiTurn> = {}): AiTurn => ({
  id: crypto.randomUUID(),
  role: 'user',
  content: 'Test message',
  timestamp: new Date().toISOString(),
  ...overrides,
})

describe('ai-session-repository', () => {
  beforeEach(async () => {
    await resetDatabase()
  })

  // --- Session CRUD ---

  it('creates a session with a default title', async () => {
    const descriptor = await createSession()
    expect(descriptor.id).toBeTruthy()
    expect(descriptor.title).toMatch(/^Session /)
    expect(descriptor.turnCount).toBe(0)
    expect(descriptor.schemaVersion).toBe(AI_SESSION_SCHEMA_VERSION)
  })

  it('creates a session with a custom title', async () => {
    const descriptor = await createSession('My research thread')
    expect(descriptor.title).toBe('My research thread')
  })

  it('lists sessions most-recently-updated first', async () => {
    const a = await createSession('First')
    // Ensure distinct updatedAt timestamps.
    await new Promise((r) => setTimeout(r, 10))
    const b = await createSession('Second')

    const sessions = await listSessions()
    expect(sessions).toHaveLength(2)
    expect(sessions[0].id).toBe(b.id)
    expect(sessions[1].id).toBe(a.id)
  })

  it('returns empty list when no sessions exist', async () => {
    expect(await listSessions()).toEqual([])
  })

  it('gets a session by ID with its turns', async () => {
    const descriptor = await createSession('Test')
    await addTurn(descriptor.id, makeTurn({ content: 'Hello' }))

    const session = await getSession(descriptor.id)
    expect(session).not.toBeNull()
    expect(session!.descriptor.id).toBe(descriptor.id)
    expect(session!.turns).toHaveLength(1)
    expect(session!.turns[0].content).toBe('Hello')
  })

  it('returns null for a missing session', async () => {
    expect(await getSession('nonexistent')).toBeNull()
  })

  it('renames a session', async () => {
    const descriptor = await createSession('Old name')
    const updated = await renameSession(descriptor.id, 'New name')
    expect(updated).not.toBeNull()
    expect(updated!.title).toBe('New name')

    const session = await getSession(descriptor.id)
    expect(session!.descriptor.title).toBe('New name')
  })

  it('returns null when renaming a missing session', async () => {
    expect(await renameSession('nonexistent', 'New name')).toBeNull()
  })

  it('deletes a session and its draft', async () => {
    const descriptor = await createSession('To delete')
    await saveDraft(descriptor.id, 'draft text')

    await deleteSession(descriptor.id)

    expect(await getSession(descriptor.id)).toBeNull()
    expect(await getDraft(descriptor.id)).toBeNull()
  })

  it('deleteSession is idempotent for missing IDs', async () => {
    await expect(deleteSession('nonexistent')).resolves.toBeUndefined()
  })

  // --- Turn management ---

  it('addTurn appends and updates turnCount', async () => {
    const descriptor = await createSession('Turns')
    await addTurn(descriptor.id, makeTurn({ role: 'user', content: 'Q1' }))
    await addTurn(
      descriptor.id,
      makeTurn({ role: 'assistant', content: 'A1', replyMeta: { provider: 'ollama', requestedTarget: 'llama3' } }),
    )

    const session = await getSession(descriptor.id)
    expect(session!.turns).toHaveLength(2)
    expect(session!.descriptor.turnCount).toBe(2)
    expect(session!.turns[1].replyMeta?.provider).toBe('ollama')
  })

  it('addTurn throws for a missing session', async () => {
    await expect(addTurn('nonexistent', makeTurn())).rejects.toThrow('Session not found')
  })

  it('setTurns replaces all turns', async () => {
    const descriptor = await createSession('Replace')
    await addTurn(descriptor.id, makeTurn({ content: 'Old' }))

    await setTurns(descriptor.id, [
      makeTurn({ content: 'New 1' }),
      makeTurn({ content: 'New 2' }),
      makeTurn({ content: 'New 3' }),
    ])

    const session = await getSession(descriptor.id)
    expect(session!.turns).toHaveLength(3)
    expect(session!.turns[0].content).toBe('New 1')
    expect(session!.descriptor.turnCount).toBe(3)
  })

  it('setTurns throws for a missing session', async () => {
    await expect(setTurns('nonexistent', [])).rejects.toThrow('Session not found')
  })

  // --- Provider attribution persistence (#1463 PR 3) ---

  it('persists provider-reported attribution on a turn across save and reload', async () => {
    const descriptor = await createSession('Attribution')
    const replyMeta = {
      provider: 'openrouter' as const,
      requestedTarget: 'openrouter/auto',
      targetKind: 'router' as const,
      servingModel: 'anthropic/claude-sonnet-4',
      requestId: 'req_abc123',
      usage: { promptTokens: 11, completionTokens: 22, totalTokens: 33 },
      finishReason: 'stop',
    }
    await setTurns(descriptor.id, [
      makeTurn({ role: 'user', content: 'question' }),
      makeTurn({ role: 'assistant', content: 'answer', replyMeta }),
    ])

    // Reload from the repository, as a fresh mount would after a reload.
    const restored = await getSession(descriptor.id)
    const assistant = restored!.turns.find((t) => t.role === 'assistant')
    expect(assistant?.replyMeta).toEqual(replyMeta)
  })

  it('persisted attribution is a truthful dispatch-time snapshot and carries no secrets', async () => {
    const descriptor = await createSession('Snapshot')
    const replyMeta = {
      provider: 'ollama' as const,
      requestedTarget: 'llama3',
      servingModel: 'llama3.1',
      requestId: 'req_snapshot',
      finishReason: 'length',
    }
    await setTurns(descriptor.id, [makeTurn({ role: 'assistant', content: 'a', replyMeta })])

    // The provider configuration may change after the turn was saved; the
    // restored attribution must remain the dispatch-time snapshot, not be
    // re-derived from the current configuration.
    const restored = await getSession(descriptor.id)
    expect(restored!.turns[0]!.replyMeta).toEqual(replyMeta)
    expect(restored!.turns[0]!.replyMeta!.provider).toBe('ollama')
    expect(restored!.turns[0]!.replyMeta!.servingModel).toBe('llama3.1')
    // replyMeta carries only attribution fields — no secrets, auth headers,
    // prompts, or raw provider bodies are persisted.
    expect(Object.keys(restored!.turns[0]!.replyMeta!).sort()).toEqual(
      ['finishReason', 'provider', 'requestId', 'requestedTarget', 'servingModel'].sort(),
    )
  })

  // --- Draft persistence ---

  it('saves and loads a draft', async () => {
    const descriptor = await createSession('Draft test')
    await saveDraft(descriptor.id, 'Hello world')

    const draft = await getDraft(descriptor.id)
    expect(draft).not.toBeNull()
    expect(draft!.content).toBe('Hello world')
    expect(draft!.sessionId).toBe(descriptor.id)
    expect(draft!.revision).toBe(1)
  })

  it('saveDraft increments revision on update', async () => {
    const descriptor = await createSession('Revision test')
    await saveDraft(descriptor.id, 'v1')
    await saveDraft(descriptor.id, 'v2')
    await saveDraft(descriptor.id, 'v3')

    const draft = await getDraft(descriptor.id)
    expect(draft!.content).toBe('v3')
    expect(draft!.revision).toBe(3)
  })

  it('returns null for a missing draft', async () => {
    expect(await getDraft('nonexistent')).toBeNull()
  })

  it('deleteDraft removes the draft', async () => {
    const descriptor = await createSession('Delete draft')
    await saveDraft(descriptor.id, 'temp')
    await deleteDraft(descriptor.id)
    expect(await getDraft(descriptor.id)).toBeNull()
  })

  it('deleteDraft is idempotent for missing IDs', async () => {
    await expect(deleteDraft('nonexistent')).resolves.toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// At-rest lock/unlock (PR 3)
// ---------------------------------------------------------------------------

/** Reads a raw stored session record straight from IndexedDB (bypasses codec). */
const readRawSession = async (id: string): Promise<unknown> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('dks-ai-sessions')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions', 'readonly').objectStore('sessions').get(id)
    request.onsuccess = () => {
      resolve(request.result)
      db.close()
    }
    request.onerror = () => reject(request.error)
  })
}

describe('ai-session-repository at-rest lock/unlock (PR 3)', () => {
  // One key per test, reused across unlock() calls within the test so that
  // re-unlocking derives the same key (as a real passphrase re-unlock would).
  let currentKey: CryptoKey
  let currentSalt: Uint8Array

  const unlock = () => {
    installAtRestSessionKey(currentKey, currentSalt)
    setAtRestEncryptionEnabled(true)
  }

  beforeEach(async () => {
    window.localStorage.clear()
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
    currentKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    currentSalt = createAtRestSalt()
    await resetDatabase()
  })

  afterEach(() => {
    window.localStorage.clear()
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
  })

  it('encrypts session bodies when unlocked and round-trips them', async () => {
    unlock()
    const descriptor = await createSession('Secret')
    await addTurn(descriptor.id, makeTurn({ content: 'top secret question' }))

    const session = await getSession(descriptor.id)
    expect(session!.turns[0]!.content).toBe('top secret question')

    // The stored body is ciphertext, not plaintext.
    const raw = (await readRawSession(descriptor.id)) as { turns: unknown }
    expect(isAtRestEnvelope(raw.turns)).toBe(true)
    expect(JSON.stringify(raw)).not.toContain('top secret')
  })

  it('refuses to read a session body while locked', async () => {
    unlock()
    const descriptor = await createSession('Secret')
    await addTurn(descriptor.id, makeTurn({ content: 'hidden' }))
    lockAtRestSession() // flag stays on, key dropped

    await expect(getSession(descriptor.id)).rejects.toBeInstanceOf(AiSessionLockedError)
  })

  it('still lists descriptors while locked', async () => {
    unlock()
    const descriptor = await createSession('Listed')
    lockAtRestSession()

    const sessions = await listSessions()
    expect(sessions.some((s) => s.id === descriptor.id)).toBe(true)
  })

  it('refuses writes while encrypted and locked (fail closed)', async () => {
    unlock()
    const descriptor = await createSession('Locked write')
    lockAtRestSession()

    await expect(createSession('nope')).rejects.toBeInstanceOf(AiSessionWriteBlockedError)
    await expect(setTurns(descriptor.id, [makeTurn()])).rejects.toBeInstanceOf(
      AiSessionWriteBlockedError,
    )
    await expect(saveDraft(descriptor.id, 'x')).rejects.toBeInstanceOf(AiSessionWriteBlockedError)
    // addTurn must decode the existing (encrypted) body first, so it reports locked.
    await expect(addTurn(descriptor.id, makeTurn())).rejects.toBeInstanceOf(AiSessionLockedError)
  })

  it('allows deleting a session while locked', async () => {
    unlock()
    const descriptor = await createSession('Delete me')
    lockAtRestSession()

    await expect(deleteSession(descriptor.id)).resolves.toBeUndefined()

    unlock()
    expect(await getSession(descriptor.id)).toBeNull()
  })

  it('refuses to read an encrypted draft while locked', async () => {
    unlock()
    const descriptor = await createSession('Draft')
    await saveDraft(descriptor.id, 'secret draft')
    lockAtRestSession()

    await expect(getDraft(descriptor.id)).rejects.toBeInstanceOf(AiSessionLockedError)
  })

  it('reads back sessions and drafts after re-unlocking with the same key', async () => {
    unlock()
    const descriptor = await createSession('Draft')
    await addTurn(descriptor.id, makeTurn({ content: 'persisted turn' }))
    await saveDraft(descriptor.id, 'persisted draft')

    lockAtRestSession()
    unlock()

    const session = await getSession(descriptor.id)
    expect(session!.turns[0]!.content).toBe('persisted turn')
    const draft = await getDraft(descriptor.id)
    expect(draft!.content).toBe('persisted draft')
  })

  it('keeps a legacy plaintext session readable after enabling encryption and re-encrypts on write', async () => {
    // Create a session while encryption is OFF — a legacy plaintext record.
    const descriptor = await createSession('Legacy')
    await addTurn(descriptor.id, makeTurn({ content: 'legacy turn' }))
    const rawBefore = (await readRawSession(descriptor.id)) as { turns: unknown }
    expect(isAtRestEnvelope(rawBefore.turns)).toBe(false)

    // Enable encryption and unlock. AI sessions have no enable-time migration,
    // so the legacy plaintext body must remain readable while unlocked.
    unlock()
    const session = await getSession(descriptor.id)
    expect(session!.turns[0]!.content).toBe('legacy turn')

    // The next write re-encrypts the body (migration-on-write).
    await addTurn(descriptor.id, makeTurn({ content: 'new turn' }))
    const rawAfter = (await readRawSession(descriptor.id)) as { turns: unknown }
    expect(isAtRestEnvelope(rawAfter.turns)).toBe(true)
    expect(JSON.stringify(rawAfter)).not.toContain('legacy turn')
  })

  it('persists provider attribution encrypted and restores it after lock/unlock (#1463 PR 3)', async () => {
    unlock()
    const descriptor = await createSession('Encrypted attribution')
    const replyMeta = {
      provider: 'openrouter' as const,
      requestedTarget: 'openrouter/auto',
      servingModel: 'anthropic/claude-sonnet-4',
      requestId: 'req_enc',
      usage: { promptTokens: 5, completionTokens: 7, totalTokens: 12 },
      finishReason: 'stop',
    }
    await setTurns(descriptor.id, [
      makeTurn({ role: 'assistant', content: 'secret answer', replyMeta }),
    ])

    // The stored body is an encrypted envelope; no readable attribution or
    // content leaks to disk.
    const raw = (await readRawSession(descriptor.id)) as { turns: unknown }
    expect(isAtRestEnvelope(raw.turns)).toBe(true)
    expect(JSON.stringify(raw)).not.toContain('claude-sonnet-4')
    expect(JSON.stringify(raw)).not.toContain('secret answer')

    // While locked, the encrypted body (with attribution) cannot be read.
    lockAtRestSession()
    await expect(getSession(descriptor.id)).rejects.toThrow(AiSessionLockedError)

    // After unlock, the attribution is restored intact.
    unlock()
    const restored = await getSession(descriptor.id)
    expect(restored!.turns[0]!.replyMeta).toEqual(replyMeta)
  })
})
