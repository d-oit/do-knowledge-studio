/**
 * Backup archive crypto: format constants plus PBKDF2/AES-256-GCM payload
 * decryption. Split from `backup.ts` (500-LOC cap) so the verifier and the
 * crypto layer stay independently reviewable; `backup.ts` re-exports the
 * constants to keep the public surface stable. The AAD construction is
 * byte-for-byte identical to the studio's `src/lib/backup/archive-crypto.ts`.
 */

/** Marker stored in every backup archive. */
export const BACKUP_FORMAT = 'do-knowledge-studio-backup' as const
/** Current archive format version. */
export const BACKUP_FORMAT_VERSION = 1
/** Oldest payload schema this build can verify without guessing. */
export const MIN_SUPPORTED_SCHEMA_VERSION = 1
/** PBKDF2-HMAC-SHA256 iterations for passphrase encryption. */
export const BACKUP_KDF_ITERATIONS = 310_000

/** Decodes base64 into bytes; throws on malformed input. */
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text)
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
}

/**
 * AAD binds the ciphertext to the format and every KDF parameter — byte-for-
 * byte identical to the studio's `archive-crypto.ts` construction (same key
 * order; JSON.stringify preserves insertion order), otherwise encrypted
 * studio archives cannot be decrypted here. The format constants below must
 * move in lockstep with the studio's `archive-format.ts`: an envelope whose
 * version fails the format gate never reaches decrypt, but a one-sided bump
 * would silently mismatch the AAD for same-version archives.
 */
const encryptionAdditionalData = (header: Record<string, unknown>): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(
    JSON.stringify({
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      algorithm: header.algorithm,
      kdf: header.kdf,
      iterations: header.iterations,
      salt: header.salt,
      iv: header.iv,
    }),
  )

/** Decrypts the archive payload; mirrors the studio crypto parameters. */
export const decryptArchivePayload = async (
  ciphertext: Uint8Array<ArrayBuffer>,
  header: Record<string, unknown>,
  passphrase: string,
): Promise<string> => {
  const subtle = globalThis.crypto.subtle
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  const key = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: fromBase64(String(header.salt)),
      iterations: Number(header.iterations),
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
  const plaintext = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64(String(header.iv)),
      additionalData: encryptionAdditionalData(header),
      tagLength: 128,
    },
    key,
    ciphertext,
  )
  return new TextDecoder('utf-8', { fatal: true }).decode(plaintext)
}
