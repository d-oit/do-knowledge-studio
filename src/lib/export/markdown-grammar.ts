import { EntityTypeSchema, StoredEntityTypeSchema } from '@/lib/studio/schema'
import type { AnyEntityType } from '@/lib/studio/types'

/**
 * Shared grammar of the single-file Markdown export (`#1398`).
 *
 * The export format was previously written down twice — the writer lived in
 * `src/components/studio/views/export-helpers.ts`, the reader in
 * `src/lib/import/markdown-export-parse.ts` — and the two disagreed on entity
 * type names: the writer HTML-escaped them (an HTML-ism that does not belong
 * in a plain-text Markdown sink) while the reader read the literal text, so a
 * type `Q&A` round-tripped into `Q&amp;A`. This module is now the single
 * source of truth for the format's constants and for the type-value codec
 * used by both sides.
 *
 * ## Type-value grammar (format version 2)
 *
 * The `**Type:**` value is the entity type **verbatim**: no HTML escaping, no
 * case changes. Markdown is plain text, the value occupies its own line, and
 * the reader takes the trimmed remainder of the line — so nothing in the
 * value can break the grammar except a line break, which the writer collapses
 * to a space ({@link formatMarkdownTypeValue}). A type literally named
 * `&amp;` is therefore written and read back as `&amp;`, never decoded.
 *
 * ## Legacy handling (files without a format line)
 *
 * Exports produced before format version 2 carry no
 * `Export format:` line, and their type values are HTML-escaped with exactly
 * the entity set the old writer emitted via `escapeHtml` (`&amp; &lt; &gt;
 * &quot; &#39;`) plus a capitalized first letter. For those files — and only
 * those files — the reader decodes exactly that entity set, exactly once, in
 * the Type-value position only ({@link parseMarkdownTypeValue}). It is a
 * single pass, so the legacy encoding of a type literally named `&amp;`
 * (`&amp;amp;` in the file) decodes back to `&amp;` and never collapses to
 * `&`, and `&amp;lt;` decodes to the literal text `&lt;`, never `<`. Legacy
 * built-ins are matched case-insensitively because the old writer
 * capitalized them; current exports match exactly, so a custom type may keep
 * a case variant of a built-in name (`Project` stays `Project`).
 */

/** First line of every Markdown export file. */
export const MARKDOWN_EXPORT_HEADER = '# DO Knowledge Studio — export'

/**
 * Version of the single-file Markdown export grammar. Version 2 writes type
 * values verbatim and stamps {@link markdownExportFormatLine} into the header
 * block; version 1 (pre-`#1398`) is the implicit, unversioned legacy format.
 */
export const MARKDOWN_EXPORT_FORMAT_VERSION = 2

/** Prefix of the header-block line carrying {@link MARKDOWN_EXPORT_FORMAT_VERSION}. */
export const MARKDOWN_EXPORT_FORMAT_PREFIX = 'Export format: '

/** Entity-type metadata line: `**Type:** <value>`. */
export const MARKDOWN_TYPE_FIELD = '**Type:**'

/** Tags metadata line: `**Tags:** #a  #b`. */
export const MARKDOWN_TAGS_FIELD = '**Tags:**'

/** Source metadata line: `**Source:** <url>`. */
export const MARKDOWN_SOURCE_FIELD = '**Source:**'

/** Created metadata line: `**Created:** YYYY-MM-DD`. */
export const MARKDOWN_CREATED_FIELD = '**Created:**'

/** Updated metadata line: `**Updated:** YYYY-MM-DD`. */
export const MARKDOWN_UPDATED_FIELD = '**Updated:**'

/** Links section heading inside an entity section. */
export const MARKDOWN_LINKS_HEADING = '**Links:**'

/** Claims section heading inside an entity section. */
export const MARKDOWN_CLAIMS_HEADING = '## Claims'

/** Placeholder written instead of an empty body. */
export const MARKDOWN_NO_BODY_PLACEHOLDER = '_(no body content)_'

/** Placeholder written instead of an empty claims list. */
export const MARKDOWN_NO_CLAIMS_PLACEHOLDER = '_(none)_'

/** Built-in type ids, derived from the schema enum (single source of truth). */
const BUILTIN_TYPE_IDS: readonly string[] = EntityTypeSchema.options

/**
 * The exact HTML entities the pre-format-2 writer emitted via `escapeHtml`,
 * keyed by entity name without the `&`/`;` delimiters.
 */
const LEGACY_TYPE_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
}

/**
 * Matches exactly the {@link LEGACY_TYPE_ENTITIES} set. `String.replace` with
 * a global regex scans the original string once and never re-scans its own
 * replacements, which is what makes the decode single-pass.
 */
const LEGACY_TYPE_ENTITY_PATTERN = /&(?:amp|lt|gt|quot|#39);/g

/** The header-block line stamped into every current Markdown export. */
export const markdownExportFormatLine = (): string =>
  `${MARKDOWN_EXPORT_FORMAT_PREFIX}${MARKDOWN_EXPORT_FORMAT_VERSION}`

/**
 * Reads the format version from an export's header block (everything before
 * the first `---` separator — the caller scopes the input so entity prose can
 * never forge a version). Returns `null` for legacy exports without the
 * format line, and `null` for a malformed value, which falls back to the
 * legacy reader.
 */
export const readMarkdownExportFormatVersion = (headerBlock: string): number | null => {
  for (const line of headerBlock.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith(MARKDOWN_EXPORT_FORMAT_PREFIX)) continue
    // The whole value must be decimal digits: parseInt would accept a
    // prefix ("2junk" -> 2) and silently read a malformed file under the
    // current rules; a non-numeric value is malformed and falls back to the
    // legacy reader, exactly like an absent format line.
    const versionText = trimmed.slice(MARKDOWN_EXPORT_FORMAT_PREFIX.length)
    if (!/^\d+$/.test(versionText)) return null
    return Number.parseInt(versionText, 10)
  }
  return null
}

/**
 * Encodes a type value for the `**Type:**` line: the stored name verbatim,
 * with line breaks collapsed to spaces so the value can never break the
 * line-based grammar (a multi-line type would otherwise inject fake content
 * or metadata lines).
 */
export const formatMarkdownTypeValue = (type: string): string =>
  type.replace(/\r\n?|\n/g, ' ')

/**
 * Single-pass decode of exactly the entity set the legacy writer emitted.
 * `&amp;amp;` decodes to `&amp;` (the literal text), never to `&`.
 */
const decodeLegacyTypeEntities = (raw: string): string =>
  raw.replace(LEGACY_TYPE_ENTITY_PATTERN, (entity) => {
    const name = entity.slice(1, -1)
    return LEGACY_TYPE_ENTITIES[name] ?? entity
  })

/**
 * Parses the value after `**Type:**` into a stored entity type.
 *
 * `formatVersion` is {@link readMarkdownExportFormatVersion}'s result for the
 * file: `null` selects the legacy rules (one-pass entity decode, then a
 * case-insensitive built-in match), a version number selects the current
 * rules (verbatim value, exact built-in match). The resolved candidate must
 * still satisfy the stored-type schema (non-blank, ≤ 64 chars, not the `all`
 * filter sentinel) — anything else returns `null` so the caller can fall back
 * with a warning instead of storing an invalid type.
 */
export const parseMarkdownTypeValue = (
  raw: string,
  formatVersion: number | null,
): AnyEntityType | null => {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const decoded = formatVersion === null ? decodeLegacyTypeEntities(trimmed) : trimmed
  const candidate =
    formatVersion === null
      ? (BUILTIN_TYPE_IDS.find((id) => id === decoded.toLowerCase()) ?? decoded)
      : (BUILTIN_TYPE_IDS.find((id) => id === decoded) ?? decoded)
  const parsed = StoredEntityTypeSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}
