/**
 * Backup archive verification (mirrors the studio's `src/lib/backup/
 * archive.ts` flow): a `.dksb` archive is a single UTF-8 JSON envelope
 * whose format/version, optional PBKDF2/AES-256-GCM ciphertext hash, payload
 * inventory, per-file SHA-256 checksums, record counts, and references are
 * all verified before anything is reported as valid. This core service is
 * dependency-free and uses the standard WebCrypto API available in both
 * browsers and Node 22+.
 *
 * The manifest, path, digest, and decryption checks live in
 * `backup-checks.ts` — the single implementation shared with the studio's
 * reader (Issue #1394); this module layers payload semantics on top.
 */

export {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  MIN_SUPPORTED_SCHEMA_VERSION,
  BACKUP_KDF_ITERATIONS,
} from './backup-crypto.js'
export {
  BACKUP_FILE_PATHS,
  OPTIONAL_BACKUP_FILE_PATHS,
  REQUIRED_BACKUP_FILE_PATHS,
  type BackupErrorCode,
  type BackupFailure,
} from './backup-checks.js'
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  MIN_SUPPORTED_SCHEMA_VERSION,
} from './backup-crypto.js'
import {
  archiveFailure,
  decodeAndVerifyCiphertext,
  decryptArchiveInner,
  REQUIRED_BACKUP_FILE_PATHS,
  OPTIONAL_BACKUP_FILE_PATHS,
  BACKUP_FILE_PATHS,
  verifyArchiveDigests,
  verifyEncryptionHeaderShape,
  verifyManifestShape,
  verifyPayloadInventory,
  type BackupFailure,
} from './backup-checks.js'

/** Tones a stored custom type definition may carry (mirrors the studio schema). */
const CUSTOM_TYPE_TONES: ReadonlySet<string> = new Set(['saffron', 'sky', 'clay', 'sage'])
/** Kinds a stored custom type field may carry (mirrors the studio schema). */
const CUSTOM_FIELD_KINDS: ReadonlySet<string> = new Set(['text', 'number', 'date', 'url'])

/** Verified archive summary (payload bodies are not returned). */
export interface VerifiedBackupSummary {
  ok: true
  formatVersion: number
  schemaVersion: number
  appVersion: string
  exportedAt: string
  encrypted: boolean
  entityCount: number
  claimCount: number
  graphEdgeCount: number
  mindMapEdgeCount: number
  linkCount: number
  tagCount: number
  graphViewCount: number
  customEntityTypeCount: number
}

/** Result of verification: either a summary or a structured failure. */
export type BackupVerifyResult = VerifiedBackupSummary | BackupFailure

/** Parses JSON; returns undefined on any parse failure. */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Structural checks on the custom type definitions carried in the canvas
 * payload. Definitions are PWA-authored data (the CLI never restores them),
 * but a verifier that ignores them would bless a tampered type list — so a
 * malformed entry fails verification while an absent list counts as zero.
 */
const checkCustomEntityTypes = (value: unknown): BackupFailure | { ok: true; count: number } => {
  if (!Array.isArray(value)) return archiveFailure('payload', ['canvas customEntityTypes is not an array'])
  const ids = new Set<string>()
  for (const def of value) {
    const rec = (def ?? {}) as Record<string, unknown>
    if (
      typeof rec.id !== 'string' || rec.id === '' ||
      typeof rec.label !== 'string' || rec.label === '' ||
      typeof rec.tone !== 'string' || !CUSTOM_TYPE_TONES.has(rec.tone)
    ) {
      return archiveFailure('payload', ['canvas customEntityTypes entry is invalid'])
    }
    if (ids.has(rec.id)) return archiveFailure('references', [`duplicate custom entity type id: ${rec.id}`])
    ids.add(rec.id)
    const fields = rec.fields ?? []
    if (!Array.isArray(fields)) return archiveFailure('payload', ['canvas customEntityTypes entry fields are invalid'])
    const fieldIds = new Set<string>()
    for (const field of fields) {
      const frec = (field ?? {}) as Record<string, unknown>
      if (
        typeof frec.id !== 'string' || frec.id === '' ||
        typeof frec.label !== 'string' || frec.label === '' ||
        typeof frec.kind !== 'string' || !CUSTOM_FIELD_KINDS.has(frec.kind)
      ) {
        return archiveFailure('payload', ['canvas customEntityTypes entry fields are invalid'])
      }
      if (fieldIds.has(frec.id)) return archiveFailure('references', [`duplicate custom field id: ${frec.id}`])
      fieldIds.add(frec.id)
    }
  }
  return { ok: true, count: value.length }
}

/** Verifies record counts and references against parsed payload files. */
const validatePayload = (
  files: Record<string, string>,
  manifest: Record<string, unknown>,
): BackupFailure | { ok: true; entityCount: number; claimCount: number; graphEdgeCount: number; mindMapEdgeCount: number; linkCount: number; tagCount: number; graphViewCount: number; customEntityTypeCount: number } => {
  const entitiesFile = parseJson(files[BACKUP_FILE_PATHS.entities] ?? '') as { entities?: unknown } | undefined
  const claimsFile = parseJson(files[BACKUP_FILE_PATHS.claims] ?? '') as { claims?: unknown } | undefined
  const canvasFile = parseJson(files[BACKUP_FILE_PATHS.canvas] ?? '') as Record<string, unknown> | undefined
  // parseJson maps both parse failures and a literal `null` body to
  // undefined/null — either way the file is not usable JSON.
  if (entitiesFile == null || claimsFile == null || canvasFile == null) {
    return archiveFailure('payload', ['payload file is not valid JSON'])
  }
  // Saved collections (ADR 060) are user data: an archive written before they
  // existed omits the file, but a present file must at least carry a
  // `savedSearches` array — a malformed or tampered payload fails
  // verification instead of blessing the archive.
  if (files[BACKUP_FILE_PATHS.searches] !== undefined) {
    const searchesFile = parseJson(files[BACKUP_FILE_PATHS.searches] ?? '') as
      | { savedSearches?: unknown }
      | null
      | undefined
    if (!searchesFile || !Array.isArray(searchesFile.savedSearches)) {
      return archiveFailure('payload', ['searches payload file is not valid JSON'])
    }
  }
  const entities = entitiesFile.entities
  const claims = claimsFile.claims
  if (!Array.isArray(entities) || !Array.isArray(claims)) {
    return archiveFailure('payload', ['entities/claims payload arrays are invalid'])
  }
  const entityIds = new Set<string>()
  for (const entity of entities) {
    const id = (entity as Record<string, unknown> | null)?.id
    if (typeof id !== 'string' || id === '') return archiveFailure('payload', ['entity record is missing an id'])
    if (entityIds.has(id)) return archiveFailure('references', [`duplicate entity id: ${id}`])
    entityIds.add(id)
  }
  const claimIds = new Set<string>()
  for (const claim of claims) {
    const record = claim as Record<string, unknown> | null
    const id = record?.id
    const entityId = record?.entityId
    if (typeof id !== 'string' || typeof entityId !== 'string') {
      return archiveFailure('payload', ['claim record is missing an id or entityId'])
    }
    if (claimIds.has(id) || entityIds.has(id)) {
      return archiveFailure('references', [`duplicate record id: ${id}`])
    }
    claimIds.add(id)
    if (!entityIds.has(entityId)) {
      return archiveFailure('references', [`claim ${id} references a missing entity: ${entityId}`])
    }
  }

  const checkEdges = (value: unknown, label: string): BackupFailure | { ok: true; count: number } => {
    if (value === undefined || value === null) return { ok: true, count: 0 }
    if (!Array.isArray(value)) return archiveFailure('references', [`${label} is not an array`])
    for (const edge of value) {
      const rec = edge as Record<string, unknown> | null
      const source = rec?.source ?? rec?.sourceId
      const target = rec?.target ?? rec?.targetId
      if ((typeof source !== 'string' || !entityIds.has(source)) || (typeof target !== 'string' || !entityIds.has(target))) {
        return archiveFailure('references', [`${label} edge references a missing entity`])
      }
    }
    return { ok: true, count: value.length }
  }

  const graph = canvasFile.graph
  const mindMap = canvasFile.mindMap
  const links = canvasFile.links
  const tags = canvasFile.tags ?? []
  const graphViews = canvasFile.graphViews ?? []
  const graphEdges = typeof graph === 'object' && graph !== null ? (graph as Record<string, unknown>).edges : graph
  const mindMapEdges = typeof mindMap === 'object' && mindMap !== null ? (mindMap as Record<string, unknown>).edges : mindMap
  const g = checkEdges(graphEdges, 'graph')
  if (!g.ok) return g
  const m = checkEdges(mindMapEdges, 'mindMap')
  if (!m.ok) return m
  const l = checkEdges(links, 'links')
  if (!l.ok) return l
  if (!Array.isArray(tags) || !Array.isArray(graphViews)) {
    return archiveFailure('payload', ['canvas tags/graphViews are not arrays'])
  }
  const typesCheck = checkCustomEntityTypes(canvasFile.customEntityTypes ?? [])
  if (!typesCheck.ok) return typesCheck

  const manifestCounts = (manifest.counts as Record<string, unknown>)
  const counts = {
    entities: entities.length,
    claims: claims.length,
    graphNodes: typeof graph === 'object' && graph !== null ? ((graph as Record<string, unknown>).nodes as unknown[] | undefined)?.length ?? 0 : 0,
    graphEdges: g.count,
    mindMapNodes: typeof mindMap === 'object' && mindMap !== null ? ((mindMap as Record<string, unknown>).nodes as unknown[] | undefined)?.length ?? 0 : 0,
    mindMapEdges: m.count,
    links: l.count,
    tags: tags.length,
  }
  if (JSON.stringify(counts) !== JSON.stringify(manifestCounts)) {
    return archiveFailure('counts', ['manifest record counts do not match the payload'])
  }
  return { ok: true,
    entityCount: entities.length,
    claimCount: claims.length,
    graphEdgeCount: g.count,
    mindMapEdgeCount: m.count,
    linkCount: l.count,
    tagCount: tags.length,
    graphViewCount: graphViews.length,
    customEntityTypeCount: typesCheck.count,
  }
}

/**
 * Verifies a backup archive. Corrupt, truncated, tampered, future-version,
 * and wrong-passphrase archives all fail before anything is reported valid.
 * @param raw - Archive text (UTF-8 JSON).
 * @param passphrase - Passphrase for encrypted archives (optional).
 * @returns A verified summary, or a structured failure.
 */
export const verifyBackupArchive = async (raw: string, passphrase?: string): Promise<BackupVerifyResult> => {
  const envelopeValue = parseJson(raw)
  if (envelopeValue === undefined) return archiveFailure('unreadable', ['backup file is not valid JSON'])
  if (typeof envelopeValue !== 'object' || envelopeValue === null || Array.isArray(envelopeValue)) {
    return archiveFailure('format', ['backup envelope is not an object'])
  }
  const envelope = envelopeValue as Record<string, unknown>
  if (envelope.format !== BACKUP_FORMAT) {
    return archiveFailure('format', ['not a do-knowledge-studio backup archive'])
  }
  if (typeof envelope.formatVersion !== 'number' || !Number.isInteger(envelope.formatVersion) || envelope.formatVersion <= 0) {
    return archiveFailure('format', ['backup format version is invalid'])
  }
  if (envelope.formatVersion > BACKUP_FORMAT_VERSION) {
    return archiveFailure('format-version', [
      `unsupported backup format version ${envelope.formatVersion}; this build supports ${BACKUP_FORMAT_VERSION}`,
    ])
  }

  const headerCheck = verifyEncryptionHeaderShape(envelope.encryption)
  if (!headerCheck.ok) return headerCheck

  let manifest: Record<string, unknown>
  let files: Record<string, string>
  if (headerCheck.encrypted) {
    if (typeof envelope.ciphertext !== 'string' || envelope.ciphertext === '') {
      return archiveFailure('format', ['encrypted backup is missing its ciphertext'])
    }
    if (!passphrase) {
      return archiveFailure('passphrase-required', ['this backup is encrypted; pass a passphrase to verify it'])
    }
    const verified = await decodeAndVerifyCiphertext(envelope.ciphertext, headerCheck.header.ciphertextSha256)
    if (!verified.ok) return verified
    const inner = await decryptArchiveInner(verified.ciphertext, headerCheck.header, passphrase)
    if (!inner.ok) return inner
    const manifestCheck = verifyManifestShape(inner.manifest)
    if (!manifestCheck.ok) return manifestCheck
    manifest = manifestCheck.manifest
    files = inner.files
  } else {
    if (envelope.manifest === undefined || envelope.files === undefined) {
      return archiveFailure('format', ['unencrypted backup is missing its manifest or files'])
    }
    if (typeof envelope.files !== 'object' || envelope.files === null || Array.isArray(envelope.files)) {
      return archiveFailure('payload', ['payload files are malformed'])
    }
    const manifestCheck = verifyManifestShape(envelope.manifest)
    if (!manifestCheck.ok) return manifestCheck
    manifest = manifestCheck.manifest
    // Object.entries yields own enumerable keys only, so a crafted
    // `__proto__` member cannot enter the file map.
    files = {}
    for (const [path, content] of Object.entries(envelope.files as Record<string, string>)) {
      files[path] = content
    }
  }

  if (Number(manifest.schemaVersion) > Number.MAX_SAFE_INTEGER || Number(manifest.schemaVersion) < MIN_SUPPORTED_SCHEMA_VERSION) {
    return archiveFailure('schema-version', [
      `backup schema version ${String(manifest.schemaVersion)} is not supported by this build`,
    ])
  }

  const inventory = verifyPayloadInventory(files, REQUIRED_BACKUP_FILE_PATHS, OPTIONAL_BACKUP_FILE_PATHS)
  if (!inventory.ok) return inventory
  const manifestEntries = manifest.files as ReadonlyArray<{ path: unknown; bytes: unknown; sha256: unknown }>
  const hashes = await verifyArchiveDigests(manifestEntries, files)
  if (!hashes.ok) return hashes
  const payload = validatePayload(files, manifest)
  if (!payload.ok) return payload

  return {
    ok: true,
    formatVersion: Number(manifest.formatVersion),
    schemaVersion: Number(manifest.schemaVersion),
    appVersion: String(manifest.appVersion),
    exportedAt: String(manifest.exportedAt),
    encrypted: headerCheck.encrypted,
    entityCount: payload.entityCount,
    claimCount: payload.claimCount,
    graphEdgeCount: payload.graphEdgeCount,
    mindMapEdgeCount: payload.mindMapEdgeCount,
    linkCount: payload.linkCount,
    tagCount: payload.tagCount,
    graphViewCount: payload.graphViewCount,
    customEntityTypeCount: payload.customEntityTypeCount,
  }
}
