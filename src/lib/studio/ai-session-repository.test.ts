import '@/test/fake-idb'
import { describe, it, expect, beforeEach } from 'vitest'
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
