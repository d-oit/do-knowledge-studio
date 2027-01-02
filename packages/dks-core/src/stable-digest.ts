/**
 * Stable, synchronous content digests (#1466).
 *
 * A double FNV-1a pass gives 64 bits of identity without a crypto API, so the
 * same input digests identically in Node and in the browser. It is a
 * dedupe/integrity key for proposal batches — NOT a security hash and not a
 * signature: untrusted content is still validated before it is used.
 */

/** FNV-1a 32-bit offset basis for the first digest half. */
const FNV_OFFSET_A = 0x811c9dc5
/** FNV-1a 32-bit offset basis for the second digest half (independent pass). */
const FNV_OFFSET_B = 0x01000193
/** FNV-1a 32-bit prime. */
const FNV_PRIME = 0x01000193

/** Renders one 32-bit FNV-1a pass over the code points of `text`. */
export const fnv1a = (text: string, offset: number): number => {
  let hash = offset >>> 0
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }
  return hash >>> 0
}

/**
 * Stable 16-hex digest of a string: two independent FNV-1a passes.
 * @param text - Input text (canonical JSON for structured values).
 * @returns 16 lowercase hex characters.
 */
export const stableDigest = (text: string): string =>
  `${fnv1a(text, FNV_OFFSET_A).toString(16).padStart(8, '0')}${fnv1a(text, FNV_OFFSET_B)
    .toString(16)
    .padStart(8, '0')}`

/** Recursively key-sorted JSON so equal values always digest equally. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    // `JSON.stringify` answers `undefined` for a function or a symbol; a
    // canonical form cannot be empty, so those become the JSON null literal.
    const encoded = JSON.stringify(value)
    return encoded === undefined ? 'null' : encoded
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`
}

