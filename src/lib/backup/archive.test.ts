import { describe, expect, it } from 'vitest'
import { verifyBackupArchive as verifyBackupArchiveCore } from 'dks-core'
import {
  BACKUP_FILE_PATHS,
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  buildBackupArchive,
  verifyBackupArchive,
  type BackupSource,
} from './archive'
import { buildRestorePreview, composeRestore } from './restore'
import { CURRENT_SCHEMA_VERSION } from '@/lib/studio/migrations'
import { createSavedSearch, EMPTY_SAVED_SEARCH_FILTER } from '@/lib/studio/saved-searches'
import { sha256Text } from './archive-crypto'
import type { Entity, Claim } from '@/lib/studio/types'

const entity = (id: string, name: string): Entity => ({
  id,
  name,
  type: 'note',
  description: `${name} description`,
  content: `${name} body`,
  tags: ['backup'],
  aliases: [],
  properties: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
})

const claim: Claim = {
  id: 'claim-1',
  entityId: 'entity-1',
  statement: 'A verifiable statement',
  evidence: 'Evidence text',
  confidence: 0.8,
  verification: 'verified',
  source: 'https://example.test/source',
  version: 2,
  editHistory: [{ statement: 'Old statement', editedAt: '2026-01-01T00:00:00.000Z' }],
}

const source: BackupSource = {
  entities: [
    entity('entity-1', 'Alpha'),
    entity('entity-2', 'Beta'),
    {
      ...entity('entity-3', 'Custom type'),
      type: 'custom-protocol',
      sourceUrl: 'https://example.test/custom',
    },
  ],
  claims: [claim],
  graph: {
    nodes: [
      { id: 'entity-1', label: 'Alpha', type: 'note', x: 0, y: 0 },
      { id: 'entity-2', label: 'Beta', type: 'note', x: 10, y: 10 },
    ],
    edges: [{ id: 'edge-1', source: 'entity-1', target: 'entity-2', relation: 'relates' }],
  },
  mindMap: {
    nodes: [
      { id: 'entity-1', label: 'Alpha', type: 'note' },
      { id: 'entity-2', label: 'Beta', type: 'note' },
    ],
    edges: [],
  },
  links: [
    {
      id: 'link-1',
      sourceId: 'entity-1',
      targetId: 'entity-2',
      type: 'relates',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  tags: [{ id: 'tag-1', name: 'backup' }],
  customEntityTypes: [
    {
      id: 'source',
      label: 'Source',
      tone: 'sky',
      fields: [{ id: 'status', label: 'Status', kind: 'text' }],
    },
  ],
  appVersion: '0.1.0',
}

const savedCollection = createSavedSearch({
  name: 'Unverified research this week',
  query: 'research',
  ...EMPTY_SAVED_SEARCH_FILTER,
  claimStatus: ['unverified'],
  updatedWithinDays: 7,
})

const sourceWithCollections: BackupSource = { ...source, savedSearches: [savedCollection] }

const parseEnvelope = (raw: string): Record<string, unknown> =>
  JSON.parse(raw) as Record<string, unknown>

describe('backup archive', () => {
  it('round-trips the full corpus without encryption', async () => {
    const raw = await buildBackupArchive(source)
    const verified = await verifyBackupArchive(raw)

    expect(verified.ok).toBe(true)
    if (!verified.ok) return
    expect(verified.backup.manifest.format).toBe(BACKUP_FORMAT)
    expect(verified.backup.manifest.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    expect(verified.backup.manifest.counts).toMatchObject({
      entities: 3,
      claims: 1,
      graphNodes: 2,
      graphEdges: 1,
      mindMapNodes: 2,
      links: 1,
      tags: 1,
    })
    expect(verified.backup.entities).toEqual(source.entities)
    expect(verified.backup.claims).toEqual(source.claims)
    expect(verified.backup.graph).toEqual(source.graph)
    expect(verified.backup.mindMap).toEqual(source.mindMap)
    expect(verified.backup.links).toEqual(source.links)
    expect(verified.backup.tags).toEqual(source.tags)
    expect(verified.backup.customEntityTypes).toEqual(source.customEntityTypes)
  })

  it('round-trips an encrypted archive and refuses a wrong passphrase', async () => {
    const raw = await buildBackupArchive(source, 'correct horse battery staple')
    const envelope = parseEnvelope(raw)
    expect(envelope.ciphertext).toBeTypeOf('string')
    expect(envelope.files).toBeNull()
    expect(raw).not.toContain('A verifiable statement')

    expect(await verifyBackupArchive(raw)).toMatchObject({ ok: false, code: 'passphrase-required' })
    expect(await verifyBackupArchive(raw, 'wrong passphrase')).toMatchObject({
      ok: false,
      code: 'decrypt-failed',
    })
    const verified = await verifyBackupArchive(raw, 'correct horse battery staple')
    expect(verified.ok).toBe(true)
  })

  it('rejects a tampered payload before parsing or store mutation', async () => {
    const raw = await buildBackupArchive(source)
    const envelope = parseEnvelope(raw)
    const files = envelope.files as Record<string, string>
    files[BACKUP_FILE_PATHS.entities] = files[BACKUP_FILE_PATHS.entities].replace('Alpha', 'Tampered')
    const tampered = JSON.stringify(envelope)

    expect(await verifyBackupArchive(tampered)).toMatchObject({ ok: false, code: 'checksum' })
  })

  it('rejects a tampered manifest count', async () => {
    const raw = await buildBackupArchive(source)
    const envelope = parseEnvelope(raw)
    const manifest = envelope.manifest as { counts: Record<string, number> }
    manifest.counts.entities = 99
    expect(await verifyBackupArchive(JSON.stringify(envelope))).toMatchObject({
      ok: false,
      code: 'counts',
    })
  })

  it('rejects truncated, corrupt, and future-version archives', async () => {
    const raw = await buildBackupArchive(source)
    expect(await verifyBackupArchive(raw.slice(0, raw.length / 2))).toMatchObject({
      ok: false,
      code: 'unreadable',
    })

    const futureFormat = parseEnvelope(raw)
    futureFormat.formatVersion = BACKUP_FORMAT_VERSION + 1
    expect(await verifyBackupArchive(JSON.stringify(futureFormat))).toMatchObject({
      ok: false,
      code: 'format-version',
    })

    const futureSchema = parseEnvelope(raw)
    const manifest = futureSchema.manifest as { schemaVersion: number }
    manifest.schemaVersion = CURRENT_SCHEMA_VERSION + 1
    expect(await verifyBackupArchive(JSON.stringify(futureSchema))).toMatchObject({
      ok: false,
      code: 'schema-version',
    })
  })

  it('accepts an older supported schema version with a preview warning', async () => {
    const raw = await buildBackupArchive(source)
    const envelope = parseEnvelope(raw)
    const manifest = envelope.manifest as { schemaVersion: number }
    manifest.schemaVersion = 1
    const verified = await verifyBackupArchive(JSON.stringify(envelope))
    expect(verified.ok).toBe(true)
    if (!verified.ok) return
    const preview = buildRestorePreview(verified.backup, { entities: [], claims: [] })
    expect(preview.warnings.some((warning) => warning.includes('older schema'))).toBe(true)
  })

  it('rejects duplicate ids and dangling references inside the archive', async () => {
    const duplicate = await buildBackupArchive({
      ...source,
      entities: [entity('entity-1', 'Alpha'), entity('entity-1', 'Duplicate')],
      claims: [],
    })
    expect(await verifyBackupArchive(duplicate)).toMatchObject({ ok: false, code: 'references' })

    const dangling = await buildBackupArchive({
      ...source,
      entities: [entity('entity-1', 'Alpha')],
      claims: [{ ...claim, entityId: 'missing-entity' }],
      graph: undefined,
      mindMap: undefined,
      links: undefined,
    })
    expect(await verifyBackupArchive(dangling)).toMatchObject({ ok: false, code: 'references' })
  })

  it('rejects a payload whose file inventory is incomplete', async () => {
    const raw = await buildBackupArchive(source)
    const envelope = parseEnvelope(raw)
    const files = envelope.files as Record<string, string>
    delete files[BACKUP_FILE_PATHS.canvas]
    expect(await verifyBackupArchive(JSON.stringify(envelope))).toMatchObject({
      ok: false,
      code: 'manifest',
    })
  })

  it('carries saved collections in a checksummed searches payload (ADR 060)', async () => {
    const raw = await buildBackupArchive(sourceWithCollections)
    const envelope = parseEnvelope(raw)
    const files = envelope.files as Record<string, string>
    expect(Object.keys(files)).toContain(BACKUP_FILE_PATHS.searches)

    const verified = await verifyBackupArchive(raw)
    expect(verified.ok).toBe(true)
    if (!verified.ok) return
    expect(verified.backup.savedSearches).toEqual([savedCollection])
  })

  it('still verifies an archive written before collections existed and restores an empty list', async () => {
    const verified = await verifyBackupArchive(await buildBackupArchive(source))
    expect(verified.ok).toBe(true)
    if (!verified.ok) return
    expect(verified.backup.savedSearches).toEqual([])
  })

  it('rejects a tampered searches payload', async () => {
    const raw = await buildBackupArchive(sourceWithCollections)
    const envelope = parseEnvelope(raw)
    const files = envelope.files as Record<string, string>
    files[BACKUP_FILE_PATHS.searches] = files[BACKUP_FILE_PATHS.searches].replace(
      'research',
      'tampered',
    )
    expect(await verifyBackupArchive(JSON.stringify(envelope))).toMatchObject({
      ok: false,
      code: 'checksum',
    })

    // Schema-valid bytes with an invalid record: re-sign the tampered file so
    // the failure comes from the payload validation, not the hash.
    const resigned = parseEnvelope(raw)
    const resignedFiles = resigned.files as Record<string, string>
    const invalidPayload = JSON.stringify({
      savedSearches: [{ ...savedCollection, name: 'x'.repeat(61) }],
    })
    resignedFiles[BACKUP_FILE_PATHS.searches] = invalidPayload
    const manifest = resigned.manifest as { files: { path: string; bytes: number; sha256: string }[] }
    const entry = manifest.files.find((file) => file.path === BACKUP_FILE_PATHS.searches)
    if (entry === undefined) throw new Error('fixture failed')
    entry.bytes = new TextEncoder().encode(invalidPayload).length
    entry.sha256 = await sha256Text(invalidPayload)
    expect(await verifyBackupArchive(JSON.stringify(resigned))).toMatchObject({
      ok: false,
      code: 'payload',
    })
  })

  it('rejects an unknown payload file outside the required and optional sets', async () => {
    const raw = await buildBackupArchive(source)
    const envelope = parseEnvelope(raw)
    const files = envelope.files as Record<string, string>
    files['data/unknown.json'] = '{}'
    expect(await verifyBackupArchive(JSON.stringify(envelope))).toMatchObject({
      ok: false,
      code: 'manifest',
    })
  })
})

describe('restore composition', () => {
  const current = { entities: [entity('entity-1', 'Current Alpha')], claims: [] as Claim[] }

  it('replace uses the archive corpus verbatim', async () => {
    const verified = await verifyBackupArchive(await buildBackupArchive(source))
    if (!verified.ok) throw new Error('fixture failed')
    const preview = buildRestorePreview(verified.backup, current)
    const composed = composeRestore(preview, current, { mode: 'replace', duplicatePolicy: 'skip' })

    expect(composed.entities).toEqual(source.entities)
    expect(composed.entities[0].name).toBe('Alpha')
  })

  it('merge skip keeps the current duplicate and appends new records', async () => {
    const verified = await verifyBackupArchive(await buildBackupArchive(source))
    if (!verified.ok) throw new Error('fixture failed')
    const preview = buildRestorePreview(verified.backup, current)
    const composed = composeRestore(preview, current, { mode: 'merge', duplicatePolicy: 'skip' })

    expect(composed.entities.map((record) => record.name)).toEqual(['Current Alpha', 'Beta', 'Custom type'])
    expect(composed.warnings.some((warning) => warning.includes('skipped'))).toBe(true)
  })

  it('merge overwrite replaces duplicate records', async () => {
    const verified = await verifyBackupArchive(await buildBackupArchive(source))
    if (!verified.ok) throw new Error('fixture failed')
    const preview = buildRestorePreview(verified.backup, current)
    const composed = composeRestore(preview, current, { mode: 'merge', duplicatePolicy: 'overwrite' })

    expect(composed.entities.map((record) => record.name)).toEqual(['Alpha', 'Beta', 'Custom type'])
  })

  it('carries saved collections through replace and merge restore', async () => {
    const verified = await verifyBackupArchive(await buildBackupArchive(sourceWithCollections))
    if (!verified.ok) throw new Error('fixture failed')
    const currentWithCollections = { ...current, savedSearches: [savedCollection] }

    const replaced = composeRestore(
      buildRestorePreview(verified.backup, currentWithCollections),
      currentWithCollections,
      { mode: 'replace', duplicatePolicy: 'skip' },
    )
    expect(replaced.savedSearches).toEqual([savedCollection])

    // A backup carrying a renamed copy of the same collection id overwrites
    // it under 'overwrite' and keeps the current record under 'skip'; either
    // way no note is touched because collections only hold filter state.
    const renamed = { ...savedCollection, name: 'Renamed' }
    const overwritten = composeRestore(
      buildRestorePreview({ ...verified.backup, savedSearches: [renamed] }, currentWithCollections),
      currentWithCollections,
      { mode: 'merge', duplicatePolicy: 'overwrite' },
    )
    expect(overwritten.savedSearches).toEqual([renamed])
    const kept = composeRestore(
      buildRestorePreview({ ...verified.backup, savedSearches: [renamed] }, currentWithCollections),
      currentWithCollections,
      { mode: 'merge', duplicatePolicy: 'skip' },
    )
    expect(kept.savedSearches).toEqual([savedCollection])
  })
})

describe('cross-package parity: the two verifiers agree on limits (plan 264 #3)', () => {
  it('both reject a manifest schema version newer than this build', async () => {
    const raw = await buildBackupArchive(source)
    const envelope = parseEnvelope(raw)
    const manifest = envelope.manifest as { schemaVersion: number }
    manifest.schemaVersion = CURRENT_SCHEMA_VERSION + 1
    const future = JSON.stringify(envelope)

    expect(await verifyBackupArchive(future)).toMatchObject({ ok: false, code: 'schema-version' })
    // Core's own verifier has no build ceiling by default (CLI behavior is
    // unchanged); the studio's shared verifier injects CURRENT_SCHEMA_VERSION.
    expect((await verifyBackupArchiveCore(future)).ok).toBe(true)
    expect(
      await verifyBackupArchiveCore(future, undefined, {
        currentSchemaVersion: CURRENT_SCHEMA_VERSION,
      }),
    ).toMatchObject({ ok: false, code: 'schema-version' })
  })

  it('both reject a saved search whose name exceeds the shared limit', async () => {
    const raw = await buildBackupArchive(sourceWithCollections)
    const envelope = parseEnvelope(raw)
    const files = envelope.files as Record<string, string>
    const invalidPayload = JSON.stringify({
      savedSearches: [{ ...savedCollection, name: 'x'.repeat(61) }],
    })
    files[BACKUP_FILE_PATHS.searches] = invalidPayload
    const manifest = envelope.manifest as { files: { path: string; bytes: number; sha256: string }[] }
    const entry = manifest.files.find((file) => file.path === BACKUP_FILE_PATHS.searches)
    if (entry === undefined) throw new Error('fixture failed')
    entry.bytes = new TextEncoder().encode(invalidPayload).length
    entry.sha256 = await sha256Text(invalidPayload)
    const resigned = JSON.stringify(envelope)

    expect(await verifyBackupArchive(resigned)).toMatchObject({ ok: false, code: 'payload' })
    // Core checks record content, not just that `savedSearches` is an array.
    expect(await verifyBackupArchiveCore(resigned)).toMatchObject({ ok: false, code: 'payload' })
  })
})

describe('cross-package parity: dks-core verifies studio-built archives (plan 264)', () => {
  it('core verifies a plain studio archive carrying saved searches', async () => {
    const raw = await buildBackupArchive(sourceWithCollections)
    const r = await verifyBackupArchiveCore(raw)
    expect(r.ok).toBe(true)
  })

  it('core verifies a passphrase-encrypted studio archive (AAD binding)', async () => {
    const raw = await buildBackupArchive(sourceWithCollections, 'correct horse battery staple')
    const r = await verifyBackupArchiveCore(raw, 'correct horse battery staple')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.encrypted).toBe(true)
  })

  it('core rejects an encrypted studio archive with the wrong passphrase', async () => {
    const raw = await buildBackupArchive(sourceWithCollections, 'correct horse battery staple')
    const r = await verifyBackupArchiveCore(raw, 'wrong')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('decrypt-failed')
  })

  it('core still verifies a studio archive without saved searches', async () => {
    const r = await verifyBackupArchiveCore(await buildBackupArchive(source))
    expect(r.ok).toBe(true)
  })
  it('core rejects a future schema version when handed the studio ceiling', async () => {
    const envelope = parseEnvelope(await buildBackupArchive(source))
    const manifest = envelope.manifest as { schemaVersion: number }
    manifest.schemaVersion = CURRENT_SCHEMA_VERSION + 1
    const r = await verifyBackupArchiveCore(JSON.stringify(envelope), undefined, {
      currentSchemaVersion: CURRENT_SCHEMA_VERSION,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('schema-version')
  })
})
