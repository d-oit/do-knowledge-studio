/**
 * Shared archive verification checks (Issue #1394, plan 264 finding 3).
 *
 * Every archive reader — the studio's Zod-based `src/lib/backup/archive.ts`
 * and this package's `verifyBackupArchive` — must enforce the same manifest,
 * path-inventory, digest, and decryption rules. This module is that single
 * implementation: dependency-free, standard WebCrypto only, with every
 * untrusted-path read own-property-safe so a manifest entry named
 * `toString` or `constructor` can never reach the prototype chain.
 *
 * The studio keeps its typed Zod contracts and its error-message surface on
 * top; the check functions here return the same structured failure codes.
 */
import {
  BACKUP_FORMAT,
  decryptArchivePayload,
  sha256Hex,
  type EncryptionHeaderFields,
  type VerifiedEncryptionHeader,
} from './backup-crypto.js'

export type { EncryptionHeaderFields, VerifiedEncryptionHeader } from './backup-crypto.js'

/** Structured failure codes (identical names to the studio UI labels). */
export type BackupErrorCode =
  | 'unreadable'
  | 'format'
  | 'format-version'
  | 'schema-version'
  | 'passphrase-required'
  | 'decrypt-failed'
  | 'checksum'
  | 'manifest'
  | 'payload'
  | 'counts'
  | 'references'

/** A backup verification failure. */
export interface BackupFailure {
  ok: false
  code: BackupErrorCode
  errors: string[]
}

/** Builds a structured verification failure. */
export const archiveFailure = (code: BackupErrorCode, errors: string[]): BackupFailure => ({
  ok: false,
  code,
  errors,
})

/** Payload file paths inside the archive. */
export const BACKUP_FILE_PATHS = {
  entities: 'data/entities.json',
  claims: 'data/claims.json',
  canvas: 'data/canvas.json',
  /** Saved collections (ADR 060); archives written before them omit the file. */
  searches: 'data/searches.json',
} as const

/** Payload paths every verifiable archive must carry (the pre-ADR-060 set). */
export const REQUIRED_BACKUP_FILE_PATHS: readonly string[] = [
  BACKUP_FILE_PATHS.entities,
  BACKUP_FILE_PATHS.claims,
  BACKUP_FILE_PATHS.canvas,
]

/**
 * Payload paths an archive may omit. Absent optional files restore as an
 * empty list, so archives written before ADR 060 still verify and restore.
 */
export const OPTIONAL_BACKUP_FILE_PATHS: readonly string[] = [BACKUP_FILE_PATHS.searches]

/** A manifest file entry as the digest check sees it (pre-typing). */
export interface ManifestFileEntryLike {
  path: unknown
  bytes: unknown
  sha256: unknown
}

const HEX_64 = /^[0-9a-f]{64}$/

/** Own-property-safe read of an archive file map. */
export const readOwnRecord = (
  files: Readonly<Record<string, string>>,
  path: string,
): string | undefined =>
  Object.prototype.hasOwnProperty.call(files, path) ? files[path] : undefined

/** Parses JSON; returns undefined on any parse failure. */
export const parseArchiveJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Structural checks on the encryption header when present. `null` (or an
 * absent field) means the archive is not encrypted. Constraints match the
 * studio's `EncryptionHeaderSchema` exactly: pinned algorithm and KDF, a
 * bounded iteration count, non-empty salt/iv, and a hex-64 ciphertext hash.
 */
export const verifyEncryptionHeaderShape = (
  value: unknown,
): { ok: true; encrypted: boolean; header: VerifiedEncryptionHeader } | BackupFailure => {
  if (value === null || value === undefined) return { ok: true, encrypted: false, header: {} as VerifiedEncryptionHeader }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return archiveFailure('format', ['backup encryption header is invalid'])
  }
  const h = value as Record<string, unknown>
  if (h.algorithm !== 'AES-256-GCM' || h.kdf !== 'PBKDF2-HMAC-SHA256') {
    return archiveFailure('format', ['backup encryption algorithm is unsupported'])
  }
  if (
    typeof h.iterations !== 'number' ||
    !Number.isInteger(h.iterations) ||
    h.iterations < 100_000 ||
    h.iterations > 10_000_000
  ) {
    return archiveFailure('format', ['backup KDF iterations are out of range'])
  }
  if (typeof h.salt !== 'string' || h.salt === '' || typeof h.iv !== 'string' || h.iv === '') {
    return archiveFailure('format', ['backup encryption salt/iv are invalid'])
  }
  if (typeof h.ciphertextSha256 !== 'string' || !HEX_64.test(h.ciphertextSha256)) {
    return archiveFailure('format', ['backup ciphertext hash is invalid'])
  }
  return { ok: true, encrypted: true, header: h as unknown as VerifiedEncryptionHeader }
}

/**
 * Decodes the base64 ciphertext and verifies it against the header's
 * declared digest before any key derivation runs.
 */
export const decodeAndVerifyCiphertext = async (
  ciphertextB64: string,
  declaredSha256: string,
): Promise<{ ok: true; ciphertext: Uint8Array<ArrayBuffer> } | BackupFailure> => {
  let ciphertext: Uint8Array<ArrayBuffer>
  try {
    const binary = atob(ciphertextB64)
    ciphertext = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
  } catch {
    return archiveFailure('unreadable', ['backup ciphertext is not valid base64'])
  }
  const hex = await sha256Hex(ciphertext)
  if (hex !== declaredSha256) {
    return archiveFailure('checksum', ['backup ciphertext checksum mismatch'])
  }
  return { ok: true, ciphertext }
}

/**
 * Decrypts the payload and returns the inner `manifest`/`files` pair after
 * shape checks; wrong passphrase and tampering reject as `decrypt-failed`,
 * a malformed inner document as `format`/`payload`.
 */
export const decryptArchiveInner = async (
  ciphertext: Uint8Array<ArrayBuffer>,
  header: EncryptionHeaderFields,
  passphrase: string,
): Promise<{ ok: true; manifest: unknown; files: Record<string, string> } | BackupFailure> => {
  let plaintext: string
  try {
    plaintext = await decryptArchivePayload(ciphertext, header, passphrase)
  } catch {
    return archiveFailure('decrypt-failed', [
      'backup could not be decrypted; the passphrase is wrong or the archive was tampered with',
    ])
  }
  const inner = parseArchiveJson(plaintext) as
    | { manifest?: unknown; files?: unknown }
    | null
    | undefined
  if (inner == null || inner.manifest === undefined || inner.files === undefined) {
    return archiveFailure('format', ['decrypted backup payload is malformed'])
  }
  if (typeof inner.files !== 'object' || inner.files === null || Array.isArray(inner.files)) {
    return archiveFailure('payload', ['decrypted payload files are malformed'])
  }
  // Object.entries yields own enumerable keys only, so prototype pollution
  // via a crafted `__proto__` member cannot enter the file map.
  const files: Record<string, string> = {}
  for (const [path, content] of Object.entries(inner.files as Record<string, string>)) {
    files[path] = content
  }
  return { ok: true, manifest: inner.manifest, files }
}

/**
 * Structural checks on the manifest object (no third-party schema lib in
 * core): format marker, positive integer versions, app version, export
 * timestamp, the eight record counts, and a non-empty file inventory whose
 * entries carry a path, a non-negative byte count, and a hex-64 digest.
 */
export const verifyManifestShape = (
  value: unknown,
): { ok: true; manifest: Record<string, unknown> } | BackupFailure => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return archiveFailure('format', ['backup manifest is not an object'])
  }
  const m = value as Record<string, unknown>
  if (m.format !== BACKUP_FORMAT) return archiveFailure('format', ['backup manifest format marker is missing'])
  if (typeof m.formatVersion !== 'number' || !Number.isInteger(m.formatVersion) || m.formatVersion <= 0) {
    return archiveFailure('format', ['backup format version is invalid'])
  }
  if (typeof m.schemaVersion !== 'number' || !Number.isInteger(m.schemaVersion) || m.schemaVersion <= 0) {
    return archiveFailure('format', ['backup schema version is invalid'])
  }
  if (typeof m.appVersion !== 'string' || m.appVersion === '') {
    return archiveFailure('format', ['backup app version is invalid'])
  }
  if (typeof m.exportedAt !== 'string' || m.exportedAt === '') {
    return archiveFailure('format', ['backup exportedAt is invalid'])
  }
  if (typeof m.counts !== 'object' || m.counts === null || Array.isArray(m.counts)) {
    return archiveFailure('format', ['backup counts are invalid'])
  }
  const counts = new Map(Object.entries(m.counts as Record<string, unknown>))
  for (const key of [
    'entities',
    'claims',
    'graphNodes',
    'graphEdges',
    'mindMapNodes',
    'mindMapEdges',
    'links',
    'tags',
  ]) {
    const v = counts.get(key)
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      return archiveFailure('format', [`backup count "${key}" is invalid`])
    }
  }
  if (!Array.isArray(m.files) || m.files.length === 0) {
    return archiveFailure('format', ['backup manifest file inventory is missing'])
  }
  for (const f of m.files) {
    if (typeof f !== 'object' || f === null) return archiveFailure('format', ['backup file entry is invalid'])
    const fe = f as Record<string, unknown>
    if (
      typeof fe.path !== 'string' ||
      fe.path === '' ||
      typeof fe.bytes !== 'number' ||
      !Number.isInteger(fe.bytes) ||
      fe.bytes < 0 ||
      typeof fe.sha256 !== 'string' ||
      !HEX_64.test(fe.sha256)
    ) {
      return archiveFailure('format', ['backup file entry is invalid'])
    }
  }
  return { ok: true, manifest: m }
}

/**
 * Verifies the payload file inventory against the required and optional
 * path sets: every required path present, nothing outside the union.
 */
export const verifyPayloadInventory = (
  files: Readonly<Record<string, string>>,
  required: readonly string[],
  optional: readonly string[],
): { ok: true } | BackupFailure => {
  const actual = new Set(Object.keys(files))
  const missing = required.filter((path) => !actual.has(path))
  if (missing.length > 0) {
    return archiveFailure('manifest', [
      `backup payload file inventory is incomplete: missing ${missing.join(', ')}`,
    ])
  }
  const allowed = new Set([...required, ...optional])
  const unexpected = [...actual].filter((path) => !allowed.has(path))
  if (unexpected.length > 0) {
    return archiveFailure('manifest', [`unexpected payload file(s): ${unexpected.join(', ')}`])
  }
  return { ok: true }
}

/**
 * Verifies each manifest-declared digest against the actual payload bytes:
 * presence (own-property-safe), byte length, and SHA-256.
 */
export const verifyArchiveDigests = async (
  entries: ReadonlyArray<ManifestFileEntryLike>,
  files: Readonly<Record<string, string>>,
): Promise<{ ok: true } | BackupFailure> => {
  for (const entry of entries) {
    const path = String(entry.path)
    const content = readOwnRecord(files, path)
    if (content === undefined) {
      return archiveFailure('checksum', [`missing payload file: ${path}`])
    }
    const bytes = new TextEncoder().encode(content)
    if (bytes.length !== Number(entry.bytes)) {
      return archiveFailure('checksum', [`payload size mismatch: ${path}`])
    }
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (hex !== String(entry.sha256)) {
      return archiveFailure('checksum', [`payload checksum mismatch: ${path}`])
    }
  }
  return { ok: true }
}
