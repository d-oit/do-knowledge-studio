import { describe, expect, it } from 'vitest'
import {
  BACKUP_FILE_PATHS,
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_KDF_ITERATIONS,
  verifyBackupArchive,
} from './backup.js'

/** Builds a plain archive envelope fixture. */
const makeEnvelope = async (
  overrides: { manifest?: Record<string, unknown>; files?: Record<string, string>; envelope?: Record<string, unknown> } = {},
): Promise<string> => {
  const files = overrides.files ?? {
    [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
    [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
    [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
  }
  const manifest = overrides.manifest ?? {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: 1,
    appVersion: '0.2.0',
    exportedAt: '2026-11-17T00:00:00.000Z',
    counts: {
      entities: 0,
      claims: 0,
      graphNodes: 0,
      graphEdges: 0,
      mindMapNodes: 0,
      mindMapEdges: 0,
      links: 0,
      tags: 0,
    },
    files: await Promise.all(
      Object.entries(files).map(async ([path, content]) => ({
        path,
        bytes: new TextEncoder().encode(content).length,
        sha256: await sha256Hex(content),
      })),
    ),
  }
  const envelope = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    encryption: null,
    manifest,
    files,
    ciphertext: null,
    ...(overrides.envelope ?? {}),
  }
  return JSON.stringify(envelope)
}

/** Computes hex sha256 (mirrors the core helper for fixtures). */
const sha256Hex = async (text: string): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Builds a valid plain archive with the given entities/claims. */
const makeValidArchive = async (
  entities: Array<Record<string, unknown>>,
  claims: Array<Record<string, unknown>>,
): Promise<string> => {
  const files = {
    [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities }),
    [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims }),
    [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
  }
  const manifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: 1,
    appVersion: '0.2.0',
    exportedAt: '2026-11-17T00:00:00.000Z',
    counts: {
      entities: entities.length,
      claims: claims.length,
      graphNodes: 0,
      graphEdges: 0,
      mindMapNodes: 0,
      mindMapEdges: 0,
      links: 0,
      tags: 0,
    },
    files: await Promise.all(
      Object.entries(files).map(async ([path, content]) => ({
        path,
        bytes: new TextEncoder().encode(content).length,
        sha256: await sha256Hex(content),
      })),
    ),
  }
  return JSON.stringify({
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    encryption: null,
    manifest,
    files,
    ciphertext: null,
  })
}

/** Builds a valid plain archive with a custom canvas payload. */
const makeArchiveWithCanvas = async (canvas: Record<string, unknown>): Promise<string> =>
  makeEnvelope({
    files: {
      [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
      [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
      [BACKUP_FILE_PATHS.canvas]: JSON.stringify(canvas),
    },
  })

describe('verifyBackupArchive (plain)', () => {
  it('verifies a valid empty archive', async () => {
    const r = await verifyBackupArchive(await makeValidArchive([], []))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.entityCount).toBe(0)
    expect(r.claimCount).toBe(0)
    expect(r.encrypted).toBe(false)
  })

  it('verifies counts and references for a populated archive', async () => {
    const archive = await makeValidArchive(
      [{ id: 'e1', name: 'One' }],
      [{ id: 'c1', entityId: 'e1', statement: 'S' }],
    )
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.entityCount).toBe(1)
    expect(r.claimCount).toBe(1)
  })

  it('fails on non-JSON input', async () => {
    const r = await verifyBackupArchive('not json')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('unreadable')
  })

  it('fails on a wrong format marker', async () => {
    const r = await verifyBackupArchive(JSON.stringify({ format: 'other' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('format')
  })

  it('fails on a future format version', async () => {
    const r = await verifyBackupArchive(await makeEnvelope({ envelope: { formatVersion: 99 } }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('format-version')
  })

  it('fails on a checksum mismatch', async () => {
    const envelope = JSON.parse(await makeEnvelope()) as { manifest: { files: Array<{ sha256: string }> } }
    envelope.manifest.files[0] = { ...envelope.manifest.files[0]!, sha256: '0'.repeat(64) }
    const r = await verifyBackupArchive(JSON.stringify(envelope))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('checksum')
  })

  it('fails when a payload file is missing', async () => {
    const files = {
      [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
      [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
    }
    const r = await verifyBackupArchive(await makeEnvelope({ files }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('manifest')
  })

  it('fails on manifest count mismatches', async () => {
    const archive = await makeValidArchive([{ id: 'e1', name: 'One' }], [])
    const envelope = JSON.parse(archive) as { manifest: { counts: { entities: number } } }
    envelope.manifest.counts.entities = 5
    const r = await verifyBackupArchive(JSON.stringify(envelope))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('counts')
  })

  it('fails when a claim references a missing entity', async () => {
    const archive = await makeValidArchive([], [{ id: 'c1', entityId: 'ghost', statement: 'S' }])
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('references')
  })

  it('fails on duplicate entity ids', async () => {
    const archive = await makeValidArchive(
      [
        { id: 'e1', name: 'One' },
        { id: 'e1', name: 'Two' },
      ],
      [],
    )
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('references')
  })

  it('reports the custom type count for a PWA-style canvas', async () => {
    const archive = await makeArchiveWithCanvas({
      graph: null,
      mindMap: null,
      links: null,
      tags: [],
      customEntityTypes: [
        {
          id: 'source',
          label: 'Source',
          tone: 'sky',
          fields: [{ id: 'status', label: 'Status', kind: 'text' }],
        },
      ],
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.customEntityTypeCount).toBe(1)
  })

  it('treats a missing customEntityTypes list as zero', async () => {
    const archive = await makeArchiveWithCanvas({ graph: null, mindMap: null, links: null, tags: [] })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.customEntityTypeCount).toBe(0)
  })

  it('fails on a malformed custom type entry', async () => {
    const archive = await makeArchiveWithCanvas({
      graph: null,
      mindMap: null,
      links: null,
      tags: [],
      customEntityTypes: [{ id: 'source', label: 'Source', tone: 'neon', fields: [] }],
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })

  it('fails on a malformed custom type field', async () => {
    const archive = await makeArchiveWithCanvas({
      graph: null,
      mindMap: null,
      links: null,
      tags: [],
      customEntityTypes: [
        { id: 'source', label: 'Source', tone: 'sky', fields: [{ id: 'when', label: 'When', kind: 'datetime' }] },
      ],
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })

  it('fails on duplicate custom type ids', async () => {
    const def = { id: 'source', label: 'Source', tone: 'sky', fields: [] }
    const archive = await makeArchiveWithCanvas({
      graph: null,
      mindMap: null,
      links: null,
      tags: [],
      customEntityTypes: [def, { ...def, label: 'Source copy' }],
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('references')
  })
  it('fails on duplicate custom field ids', async () => {
    const archive = await makeArchiveWithCanvas({
      graph: null,
      mindMap: null,
      links: null,
      tags: [],
      customEntityTypes: [
        {
          id: 'source',
          label: 'Source',
          tone: 'sky',
          fields: [
            { id: 'status', label: 'Status', kind: 'text' },
            { id: 'status', label: 'State', kind: 'text' },
          ],
        },
      ],
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('references')
  })
})
describe('verifyBackupArchive (saved-searches payload inventory, ADR 060)', () => {
  const makeEnvelopeWithSearches = async (savedSearches: unknown): Promise<string> => {
    const files: Record<string, string> = {
      [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
      [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
      [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
    }
    if (savedSearches !== undefined) {
      files[BACKUP_FILE_PATHS.searches] = JSON.stringify({ savedSearches })
    }
    return makeEnvelope({ files })
  }

  const validSavedSearch = {
    id: 's1',
    name: 'Unverified research',
    query: 'research',
    mode: 'hybrid',
    types: [],
    tags: [],
    claimStatus: ['unverified'],
    minConfidence: 0,
    updatedWithinDays: 7,
    hasConflictsOnly: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  }

  it('verifies a 4-file archive carrying saved searches', async () => {
    const r = await verifyBackupArchive(await makeEnvelopeWithSearches([validSavedSearch]))
    expect(r.ok).toBe(true)
  })

  it('rejects a saved search whose name exceeds the shared limit', async () => {
    const r = await verifyBackupArchive(
      await makeEnvelopeWithSearches([{ ...validSavedSearch, name: 'x'.repeat(61) }]),
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })

  it('rejects more saved searches than the shared cap', async () => {
    const tooMany = Array.from({ length: 51 }, (_, index) => ({ ...validSavedSearch, id: `s${index}` }))
    const r = await verifyBackupArchive(await makeEnvelopeWithSearches(tooMany))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })

  it('applies an injected payload validator only after its own checks pass', async () => {
    const valid = await makeEnvelopeWithSearches([validSavedSearch])
    const rejecting = await verifyBackupArchive(valid, undefined, {
      validatePayloadRecords: () => 'studio schema rejected a record',
    })
    expect(rejecting).toMatchObject({ ok: false, code: 'payload' })

    // A structural failure wins over the injected validator: the hook never
    // gets a chance to bless a malformed archive.
    const malformed = await makeEnvelopeWithSearches([{ ...validSavedSearch, mode: 'bogus' }])
    let called = false
    const r = await verifyBackupArchive(malformed, undefined, {
      validatePayloadRecords: () => {
        called = true
        return null
      },
    })
    expect(r).toMatchObject({ ok: false, code: 'payload' })
    expect(called).toBe(false)

    const accepted = await verifyBackupArchive(valid, undefined, { validatePayloadRecords: () => null })
    expect(accepted.ok).toBe(true)
  })

  it('honors a caller-supplied schema ceiling', async () => {
    const envelope = JSON.parse(await makeEnvelope()) as { manifest: { schemaVersion: number } }
    envelope.manifest.schemaVersion = 3
    const raw = JSON.stringify(envelope)
    // No ceiling supplied: only the minimum is enforced, as for every CLI use.
    expect((await verifyBackupArchive(raw)).ok).toBe(true)
    expect(await verifyBackupArchive(raw, undefined, { currentSchemaVersion: 2 })).toMatchObject({
      ok: false,
      code: 'schema-version',
    })
  })

  it('still verifies a 3-file archive written before ADR 060', async () => {
    const r = await verifyBackupArchive(await makeEnvelopeWithSearches(undefined))
    expect(r.ok).toBe(true)
  })

  it('rejects an unexpected extra payload file', async () => {
    const archive = await makeEnvelope({
      files: {
        [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
        [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
        [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
        'data/extra.json': JSON.stringify({ nope: true }),
      },
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('manifest')
  })

  it('fails a present-but-malformed searches payload', async () => {
    const archive = await makeEnvelope({
      files: {
        [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
        [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
        [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
        [BACKUP_FILE_PATHS.searches]: JSON.stringify({ nope: true }),
      },
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })

  it('fails a literal-null searches body with a structured failure, not a throw', async () => {
    const archive = await makeEnvelope({
      files: {
        [BACKUP_FILE_PATHS.entities]: JSON.stringify({ entities: [] }),
        [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
        [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
        [BACKUP_FILE_PATHS.searches]: 'null',
      },
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })

  it('fails a literal-null entities body with a structured failure, not a throw', async () => {
    const archive = await makeEnvelope({
      files: {
        [BACKUP_FILE_PATHS.entities]: 'null',
        [BACKUP_FILE_PATHS.claims]: JSON.stringify({ claims: [] }),
        [BACKUP_FILE_PATHS.canvas]: JSON.stringify({ graph: null, mindMap: null, links: null, tags: [] }),
      },
    })
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('payload')
  })
})

const encryptFixture = async (plaintext: string, passphrase: string): Promise<{ salt: string; iv: string; ciphertext: string; ciphertextSha256: string }> => {
  const subtle = globalThis.crypto.subtle
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const b64 = (bytes: Uint8Array): string => {
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    return btoa(bin)
  }
  // The studio binds the ciphertext to the format and every KDF parameter
  // (src/lib/backup/archive-crypto.ts `additionalData`); the fixture must
  // encrypt the same way or core decrypt rejects real archives.
  const additionalData = new TextEncoder().encode(
    JSON.stringify({
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      algorithm: 'AES-256-GCM',
      kdf: 'PBKDF2-HMAC-SHA256',
      iterations: BACKUP_KDF_ITERATIONS,
      salt: b64(salt),
      iv: b64(iv),
    }),
  )
  const keyMaterial = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: BACKUP_KDF_ITERATIONS },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  )
  const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData, tagLength: 128 }, key, new TextEncoder().encode(plaintext)))
  const digest = new Uint8Array(await subtle.digest('SHA-256', ciphertext))
  return {
    salt: b64(salt),
    iv: b64(iv),
    ciphertext: b64(ciphertext),
    ciphertextSha256: [...digest].map((b) => b.toString(16).padStart(2, '0')).join(''),
  }
}

describe('verifyBackupArchive (encrypted)', () => {
  const makeEncrypted = async (passphrase: string): Promise<string> => {
    const plain = await makeValidArchive([], [])
    const inner = JSON.parse(plain) as { manifest: unknown; files: unknown }
    const enc = await encryptFixture(JSON.stringify({ manifest: inner.manifest, files: inner.files }), passphrase)
    return JSON.stringify({
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      encryption: {
        algorithm: 'AES-256-GCM',
        kdf: 'PBKDF2-HMAC-SHA256',
        iterations: BACKUP_KDF_ITERATIONS,
        salt: enc.salt,
        iv: enc.iv,
        ciphertextSha256: enc.ciphertextSha256,
      },
      manifest: null,
      files: null,
      ciphertext: enc.ciphertext,
    })
  }

  it('verifies an encrypted archive with the correct passphrase', async () => {
    const archive = await makeEncrypted('correct horse')
    const r = await verifyBackupArchive(archive, 'correct horse')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.encrypted).toBe(true)
  })

  it('requires a passphrase', async () => {
    const archive = await makeEncrypted('correct horse')
    const r = await verifyBackupArchive(archive)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('passphrase-required')
  })

  it('fails with a wrong passphrase', async () => {
    const archive = await makeEncrypted('correct horse')
    const r = await verifyBackupArchive(archive, 'wrong')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('decrypt-failed')
  })

  it('reports a tampered ciphertext as checksum, not decrypt-failed (hash first)', async () => {
    // Flip one byte of ciphertext while KEEPING the declared
    // ciphertextSha256 stale. If verification checked the hash before
    // decrypting, the failure is 'checksum'; a decrypt-first order would
    // surface 'decrypt-failed' (or corrupt output) instead.
    const archive = await makeEncrypted('correct horse')
    const parsed = JSON.parse(archive) as { ciphertext: string }
    const raw = atob(parsed.ciphertext)
    // Flip a bit well past the GCM header/IV region.
    const idx = Math.floor(raw.length / 2)
    const flipped = String.fromCharCode((raw.charCodeAt(idx) ^ 0x01) & 0xff)
    parsed.ciphertext = btoa(raw.slice(0, idx) + flipped + raw.slice(idx + 1))
    const r = await verifyBackupArchive(JSON.stringify(parsed), 'correct horse')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('checksum')
  })
})
