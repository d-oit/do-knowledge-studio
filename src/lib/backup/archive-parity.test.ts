import { describe, expect, it } from 'vitest'
import { verifyBackupArchive as verifyBackupArchiveCore } from 'dks-core'
import { BACKUP_FILE_PATHS, buildBackupArchive, verifyBackupArchive, type BackupSource } from './archive'
import { createSavedSearch, EMPTY_SAVED_SEARCH_FILTER } from '@/lib/studio/saved-searches'
import { sha256Text } from './archive-crypto'
import type { Claim, Entity } from '@/lib/studio/types'

/**
 * Cross-reader parity for backup archive verification (Issue #1394).
 *
 * The studio reader (Zod contracts) and the dks-core reader (CLI) are fed
 * byte-identical fixtures — plain and encrypted, with and without saved
 * collections — and must agree on accepting them and on rejecting every
 * tampered variant with the same structured failure code, before any state
 * change could happen.
 */

const PASSPHRASE = 'parity-passphrase-1394'

const entity = (id: string, name: string): Entity => ({
  id,
  name,
  type: 'note',
  description: `${name} description`,
  content: `${name} body`,
  tags: ['parity'],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
})

const claim: Claim = {
  id: 'claim-1',
  entityId: 'entity-1',
  statement: 'A parity statement',
  evidence: 'Evidence text',
  confidence: 0.8,
  verification: 'verified',
  source: 'https://example.test/source',
  version: 2,
  editHistory: [],
}

const baseSource: BackupSource = {
  entities: [entity('entity-1', 'Alpha'), entity('entity-2', 'Beta')],
  claims: [claim],
  graph: {
    nodes: [
      { id: 'entity-1', label: 'Alpha', type: 'note', x: 0, y: 0 },
      { id: 'entity-2', label: 'Beta', type: 'note', x: 10, y: 10 },
    ],
    edges: [{ id: 'edge-1', source: 'entity-1', target: 'entity-2', relation: 'relates' }],
  },
  appVersion: '0.1.0',
}

const savedCollection = createSavedSearch({
  name: 'Parity collection',
  query: 'parity',
  ...EMPTY_SAVED_SEARCH_FILTER,
})

const withSearches: BackupSource = { ...baseSource, savedSearches: [savedCollection] }

type FixtureName = 'plain' | 'plain-searches' | 'encrypted' | 'encrypted-searches'

const buildFixture = (name: FixtureName): Promise<string> => {
  const encrypted = name.startsWith('encrypted')
  const source = name.endsWith('searches') ? withSearches : baseSource
  return buildBackupArchive(source, encrypted ? PASSPHRASE : undefined)
}

const parseEnvelope = (raw: string): Record<string, unknown> => JSON.parse(raw) as Record<string, unknown>

interface Mutation {
  name: string
  /** Applies the tamper to the parsed envelope (plain fixtures only). */
  apply?: (envelope: Record<string, unknown>) => void | Promise<void>
  /** Overrides the passphrase the readers receive (encrypted fixtures). */
  passphrase?: string
  expectedCode: string
  /** Only meaningful for encrypted fixtures. */
  encryptedOnly?: boolean
  /** Only meaningful for plain fixtures: the payload files of an encrypted
   * archive live inside the ciphertext, so envelope-level edits do not apply. */
  plainOnly?: boolean
}

const digestOtherText = await sha256Text('not the ciphertext')

const mutations: Mutation[] = [
  {
    name: 'rejects an envelope missing the encryption field',
    apply: (envelope) => {
      delete envelope.encryption
    },
    expectedCode: 'format',
  },
  {
    name: 'rejects KDF iterations below the floor',
    apply: (envelope) => {
      ;(envelope.encryption as Record<string, unknown>).iterations = 99_999
    },
    expectedCode: 'format',
    encryptedOnly: true,
  },
  {
    name: 'rejects an unsupported algorithm',
    apply: (envelope) => {
      ;(envelope.encryption as Record<string, unknown>).algorithm = 'AES-256-CBC'
    },
    expectedCode: 'format',
    encryptedOnly: true,
  },
  {
    name: 'rejects a non-hex ciphertext digest in the header',
    apply: (envelope) => {
      ;(envelope.encryption as Record<string, unknown>).ciphertextSha256 = 'not-hex-at-all'
    },
    expectedCode: 'format',
    encryptedOnly: true,
  },
  {
    name: 'rejects ciphertext whose digest does not match the header',
    apply: (envelope) => {
      ;(envelope.encryption as Record<string, unknown>).ciphertextSha256 = digestOtherText
    },
    expectedCode: 'checksum',
    encryptedOnly: true,
  },
  {
    name: 'rejects a wrong passphrase',
    passphrase: 'deliberately wrong',
    expectedCode: 'decrypt-failed',
    encryptedOnly: true,
  },
  {
    name: 'rejects a tampered payload file by hash',
    apply: (envelope) => {
      const files = envelope.files as Record<string, string>
      files[BACKUP_FILE_PATHS.entities] = files[BACKUP_FILE_PATHS.entities].replace('Alpha', 'Tampered')
    },
    expectedCode: 'checksum',
    plainOnly: true,
  },
  {
    name: 'rejects a missing required payload path',
    apply: (envelope) => {
      const files = envelope.files as Record<string, string>
      delete files[BACKUP_FILE_PATHS.canvas]
    },
    expectedCode: 'manifest',
    plainOnly: true,
  },
  {
    name: 'rejects an unknown payload path',
    apply: (envelope) => {
      const files = envelope.files as Record<string, string>
      files['data/unknown.json'] = '{}'
    },
    expectedCode: 'manifest',
    plainOnly: true,
  },
]

describe('cross-reader parity: studio and dks-core verify the same archives (Issue #1394)', () => {
  for (const fixtureName of ['plain', 'plain-searches', 'encrypted', 'encrypted-searches'] as const) {
    it(`both readers accept the ${fixtureName} fixture`, async () => {
      const raw = await buildFixture(fixtureName)
      const studio = await verifyBackupArchive(raw, PASSPHRASE)
      expect(studio.ok).toBe(true)
      const core = await verifyBackupArchiveCore(raw, PASSPHRASE)
      expect(core.ok).toBe(true)
      if (core.ok && fixtureName.includes('searches')) {
        expect(core.entityCount).toBe(baseSource.entities.length)
      }
    })
  }

  for (const mutation of mutations) {
    for (const fixtureName of ['plain', 'plain-searches', 'encrypted', 'encrypted-searches'] as const) {
      if (mutation.encryptedOnly && !fixtureName.startsWith('encrypted')) continue
      if (mutation.plainOnly && fixtureName.startsWith('encrypted')) continue
      it(`${mutation.name} — ${fixtureName}: both readers agree`, async () => {
        const raw = await buildFixture(fixtureName)
        const envelope = parseEnvelope(raw)
        await mutation.apply?.(envelope)
        const tampered = JSON.stringify(envelope)
        const passphrase = mutation.passphrase ?? (fixtureName.startsWith('encrypted') ? PASSPHRASE : undefined)

        const studio = await verifyBackupArchive(tampered, passphrase)
        const core = await verifyBackupArchiveCore(tampered, passphrase)

        expect(studio.ok).toBe(false)
        expect(core.ok).toBe(false)
        if (!studio.ok && !core.ok) {
          expect(studio.code).toBe(mutation.expectedCode)
          expect(core.code).toBe(mutation.expectedCode)
        }
      })
    }
  }

  it('rejects the same out-of-range saved searches in both readers', async () => {
    const invalidSavedSearches: Record<string, unknown>[] = [
      { ...savedCollection, updatedWithinDays: 3651 },
      { ...savedCollection, updatedWithinDays: -1 },
      { ...savedCollection, updatedWithinDays: 1.5 },
      { ...savedCollection, types: [42] },
      { ...savedCollection, tags: ['ok', 7] },
      { ...savedCollection, query: 'q'.repeat(501) },
      { ...savedCollection, types: Array.from({ length: 21 }, (_, i) => `t${i}`) },
      { ...savedCollection, tags: Array.from({ length: 51 }, (_, i) => `tag-${i}`) },
      { ...savedCollection, claimStatus: ['bogus'] },
      { ...savedCollection, minConfidence: 1.1 },
      { ...savedCollection, id: '' },
      { ...savedCollection, name: '' },
      { ...savedCollection, createdAt: '' },
      { ...savedCollection, updatedWithinDays: undefined },
    ]
    for (const invalid of invalidSavedSearches) {
      const source = { ...baseSource, savedSearches: [invalid as never] }
      const raw = await buildBackupArchive(source)
      // buildBackupArchive does not validate, so the fixture reaches both readers.
      const studio = await verifyBackupArchive(raw)
      const core = await verifyBackupArchiveCore(raw)
      expect(studio, JSON.stringify(invalid)).toMatchObject({ ok: false, code: 'payload' })
      expect(core, JSON.stringify(invalid)).toMatchObject({ ok: false, code: 'payload' })
    }
  })

  it('accepts the boundary values of the saved-search schema in both readers', async () => {
    const boundary = {
      ...savedCollection,
      name: 'n'.repeat(60),
      query: 'q'.repeat(500),
      types: Array.from({ length: 20 }, (_, i) => `t${i}`),
      tags: Array.from({ length: 50 }, (_, i) => `tag-${i}`),
      updatedWithinDays: 3650,
    }
    const raw = await buildBackupArchive({ ...baseSource, savedSearches: [boundary as never] })
    expect(await verifyBackupArchive(raw)).toMatchObject({ ok: true })
    expect(await verifyBackupArchiveCore(raw)).toMatchObject({ ok: true })
  })

  it('treats a prototype-named manifest path as a missing file, not a chain read', async () => {
    // Fail-first guard for the shared own-property-safe digest check: the
    // studio reader previously indexed files[entry.path] directly, so an
    // untrusted path like 'toString' hit the prototype chain and produced a
    // bogus "checksum mismatch" instead of "missing payload file".
    const raw = await buildFixture('plain')
    const envelope = parseEnvelope(raw)
    const manifest = envelope.manifest as { files: { path: string; bytes: number; sha256: string }[] }
    const entry = manifest.files[0]
    entry.path = 'toString'
    entry.bytes = 3
    entry.sha256 = await sha256Text('abc')
    const tampered = JSON.stringify(envelope)

    for (const verify of [verifyBackupArchive, verifyBackupArchiveCore]) {
      const result = await verify(tampered)
      expect(result).toMatchObject({ ok: false, code: 'checksum' })
      if (!result.ok) {
        expect(result.errors.join(' ')).toContain('missing payload file: toString')
      }
    }
  })
})
