import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  AiSessionLockedError,
  AiSessionWriteBlockedError,
  decodeDraftContent,
  decodeSessionBody,
  encodeDraftContent,
  encodeSessionBody,
} from './ai-session-at-rest'
import { isAtRestEnvelope, createAtRestSalt, type AtRestEnvelope } from './at-rest-crypto'
import {
  installAtRestSessionKey,
  lockAtRestSession,
  setAtRestEncryptionEnabled,
} from './at-rest-session'
import type { AiTurn } from './ai-session-types'

/** Generates a throwaway AES-GCM key quickly (no PBKDF2) for session tests. */
const generateKey = (): Promise<CryptoKey> =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

const makeTurns = (): AiTurn[] => [
  { id: 't1', role: 'user', content: 'What is TRIZ?', timestamp: '2026-12-26T10:00:00.000Z' },
  {
    id: 't2',
    role: 'assistant',
    content: 'A problem-solving methodology.',
    timestamp: '2026-12-26T10:00:05.000Z',
    replyMeta: { provider: 'openrouter', requestedTarget: 'openrouter/auto' },
  },
]

describe('ai-session-at-rest codec', () => {
  beforeEach(() => {
    window.localStorage.clear()
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
  })

  afterEach(() => {
    window.localStorage.clear()
    lockAtRestSession()
    setAtRestEncryptionEnabled(false)
  })

  it('passes session bodies through as plaintext when encryption is off', async () => {
    const turns = makeTurns()
    const stored = await encodeSessionBody(turns)
    expect(isAtRestEnvelope(stored)).toBe(false)
    expect(stored).toEqual(turns)
    expect(await decodeSessionBody(stored)).toEqual(turns)
  })

  it('encrypts session bodies when a session key is held and round-trips them', async () => {
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)

    const turns = makeTurns()
    const stored = await encodeSessionBody(turns)
    expect(isAtRestEnvelope(stored)).toBe(true)
    // The plaintext must not be visible in the stored envelope.
    expect(JSON.stringify(stored)).not.toContain('TRIZ')

    expect(await decodeSessionBody(stored)).toEqual(turns)
  })

  it('refuses to read an encrypted body while the workspace is locked', async () => {
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)
    const stored = await encodeSessionBody(makeTurns())

    // Lock: drop the key, keep the flag on.
    lockAtRestSession()

    await expect(decodeSessionBody(stored)).rejects.toBeInstanceOf(AiSessionLockedError)
  })

  it('refuses to write a body while encryption is enabled but locked (fail closed)', async () => {
    setAtRestEncryptionEnabled(true)
    lockAtRestSession()
    await expect(encodeSessionBody(makeTurns())).rejects.toBeInstanceOf(AiSessionWriteBlockedError)
  })

  it('refuses to read a plaintext body while the workspace is locked', async () => {
    setAtRestEncryptionEnabled(true)
    lockAtRestSession()
    await expect(decodeSessionBody(makeTurns())).rejects.toBeInstanceOf(AiSessionLockedError)
  })

  it('reads a legacy plaintext body while unlocked (migration-on-write)', async () => {
    // AI sessions have no enable-time migration, so a record that predates
    // encryption must stay readable once the workspace is unlocked; it is
    // re-encrypted on the next write rather than stranded.
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)
    const turns = makeTurns()
    expect(await decodeSessionBody(turns)).toEqual(turns)
  })

  it('fails closed on a tampered ciphertext', async () => {
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)
    const stored = await encodeSessionBody(makeTurns())
    if (!isAtRestEnvelope(stored)) throw new Error('expected an envelope')
    // isAtRestEnvelope is a boolean check, not a type predicate, so narrow explicitly.
    const envelope = stored as AtRestEnvelope
    const tampered = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + 'AAAA' }

    await expect(decodeSessionBody(tampered)).rejects.toThrow()
  })

  it('fails closed when decrypting with the wrong key', async () => {
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)
    const stored = await encodeSessionBody(makeTurns())

    const otherKey = await generateKey()
    installAtRestSessionKey(otherKey, createAtRestSalt())

    await expect(decodeSessionBody(stored)).rejects.toThrow()
  })

  it('rejects a decoded body that is not a turn list', async () => {
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)
    // Encrypt a non-array value, then attempt to read it as a session body.
    const { encryptAtRestWithKey } = await import('./at-rest-crypto')
    const salt = createAtRestSalt()
    installAtRestSessionKey(key, salt)
    const bogus = await encryptAtRestWithKey({ not: 'a turn list' }, key, salt)

    await expect(decodeSessionBody(bogus)).rejects.toThrow()
  })

  it('round-trips draft content when unlocked and refuses when locked', async () => {
    const key = await generateKey()
    installAtRestSessionKey(key, createAtRestSalt())
    setAtRestEncryptionEnabled(true)

    const stored = await encodeDraftContent('half-typed question')
    expect(isAtRestEnvelope(stored)).toBe(true)
    expect(await decodeDraftContent(stored)).toBe('half-typed question')

    lockAtRestSession()
    await expect(decodeDraftContent(stored)).rejects.toBeInstanceOf(AiSessionLockedError)
  })

  it('passes draft content through as plaintext when encryption is off', async () => {
    const stored = await encodeDraftContent('plain draft')
    expect(isAtRestEnvelope(stored)).toBe(false)
    expect(await decodeDraftContent(stored)).toBe('plain draft')
  })
})
