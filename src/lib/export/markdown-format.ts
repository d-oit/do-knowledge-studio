/**
 * Shared single-file Markdown export grammar (plan 264 #17).
 *
 * The writer (`src/components/studio/views/export-helpers.ts`) and the reader
 * (`src/lib/import/markdown-export-parse.ts`) both import these helpers so the
 * two halves cannot drift: a type the writer encodes is a type the reader
 * decodes, and the metadata/body boundary is defined once.
 *
 * The format is deliberately plain Markdown (portable to Obsidian/Logseq), so
 * encoding must stay reversible without HTML entities: the type line carries
 * the raw type, decoded verbatim by the reader.
 */

/** First line of every Markdown export file. */
export const MARKDOWN_EXPORT_HEADER = '# DO Knowledge Studio — export'

/** Prefix of the entity type metadata line. */
export const TYPE_LINE_PREFIX = '**Type:**'

/** Prefix of the source URL metadata line. */
export const SOURCE_LINE_PREFIX = '**Source:**'

/** Prefix of the description blockquote lines (one per description line). */
export const DESCRIPTION_LINE_PREFIX = '> '

/** Placeholder written in place of an empty body. */
export const NO_BODY_PLACEHOLDER = '_(no body content)_'

/**
 * Encodes an entity type for the type line.
 *
 * Types are persisted ids from `StoredEntityTypeSchema` (built-ins plus
 * plugin-registered strings up to 64 chars). They are written verbatim: no
 * HTML escaping and no capitalization, since the reader's old lowercase match
 * against four built-ins silently turned every custom type into `concept`.
 * The line is Markdown metadata, not HTML, so `<`/`&` need no escaping.
 */
export const encodeExportType = (type: string): string => type

/** Decodes the type line back to the stored type id. */
export const decodeExportType = (line: string): string | null => {
  if (!line.startsWith(TYPE_LINE_PREFIX)) return null
  const raw = line.slice(TYPE_LINE_PREFIX.length).trim()
  return raw === '' ? null : raw
}

/** Extracts the source URL from its metadata line, if any. */
export const decodeExportSource = (line: string): string | null => {
  if (!line.startsWith(SOURCE_LINE_PREFIX)) return null
  const raw = line.slice(SOURCE_LINE_PREFIX.length).trim()
  return raw === '' ? null : raw
}
