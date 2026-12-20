import type { Claim, Entity, VerificationStatus } from '@/lib/studio/types'
import {
  MARKDOWN_CLAIMS_HEADING,
  MARKDOWN_CREATED_FIELD,
  MARKDOWN_EXPORT_FORMAT_VERSION,
  MARKDOWN_EXPORT_HEADER,
  MARKDOWN_LINKS_HEADING,
  MARKDOWN_NO_BODY_PLACEHOLDER,
  MARKDOWN_NO_CLAIMS_PLACEHOLDER,
  MARKDOWN_SOURCE_FIELD,
  MARKDOWN_TAGS_FIELD,
  MARKDOWN_TYPE_FIELD,
  MARKDOWN_UPDATED_FIELD,
  parseMarkdownTypeValue,
  readMarkdownExportFormatVersion,
} from '@/lib/export/markdown-grammar'
import { sanitizeUrl } from '@/lib/security'
import {
  buildVaultLinkIndex,
  convertVaultLinks,
  type MarkdownImportResult,
  type VaultEntityDraft,
} from './markdown-import'

/**
 * Round-trip parser for `buildMarkdownExport` output (issue #1054).
 *
 * The single-file Markdown export is the only shape this module reads: it is
 * detected by the `# DO Knowledge Studio — export` header and reversed
 * section by section (`---` separators, `# Name` headings, `**Type:**` /
 * `**Tags:**` metadata, `**Links:**`, `## Claims`). Wikilinks in content are
 * re-resolved against the section names through the shared vault linker, so
 * export → import preserves the link graph by name (ids are library-local and
 * are re-derived).
 *
 * The grammar — header, format version, field markers, and the type-value
 * codec — is shared with the writer via `@/lib/export/markdown-grammar`
 * (#1398). Files stamped with an unsupported format version are rejected;
 * unversioned (legacy) files are read with the legacy type-value rules
 * documented in the grammar module.
 */

/** The header constant lives in the shared grammar; re-exported for callers. */
export { MARKDOWN_EXPORT_HEADER }

/** Claim confidence percent shown in export lines (`confidence: 90%`). */
const CLAIM_LINE_PATTERN =
  /^- \[(unverified|verified|disputed)\] (.+) \(confidence: (\d+)%(, source: (.+?))?\)( — _(.+)_)?$/

/** `**Tags:** #a  #b` line → tag names. */
const EXPORT_TAG_PATTERN = /#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu

/** `- → <targetId> — <relation>` line in the `**Links:**` block. */
const LINK_LINE_PATTERN = /^- → (.+) — (.+)$/

/** A metadata line belongs to the header block, never to the body content. */
const isMetadataLine = (line: string): boolean =>
  line.startsWith(MARKDOWN_TYPE_FIELD) ||
  line.startsWith(MARKDOWN_TAGS_FIELD) ||
  line.startsWith(MARKDOWN_SOURCE_FIELD) ||
  line.startsWith(MARKDOWN_CREATED_FIELD) ||
  line.startsWith(MARKDOWN_UPDATED_FIELD) ||
  line.startsWith('> ') ||
  line === MARKDOWN_NO_BODY_PLACEHOLDER

/** One parsed claim line from a `## Claims` block. */
interface ExportClaim {
  verification: VerificationStatus
  statement: string
  confidence: number
  source?: string
  evidence?: string
}

/** One parsed export section before link resolution. */
interface ExportSection {
  name: string
  type: Entity['type']
  tags: string[]
  description: string
  content: string
  createdAt: string
  updatedAt: string
  /** Sanitized `**Source:**` URL; empty when absent or unsafe. */
  sourceUrl: string
  links: { targetId: string; relation: string }[]
  claims: ExportClaim[]
}

/** True when the text is a Markdown export file (not a vault note). */
export const isMarkdownExportFile = (text: string): boolean =>
  text.startsWith(MARKDOWN_EXPORT_HEADER)

/** Parses one `## Claims` line; null for unparseable lines. */
const parseClaimLine = (line: string): ExportClaim | null => {
  const match = line.match(CLAIM_LINE_PATTERN)
  if (!match) return null
  const source = match[5]?.trim()
  return {
    verification: (match[1] ?? 'unverified') as VerificationStatus,
    statement: (match[2] ?? '').trim(),
    confidence: Math.min(100, Math.max(0, Number(match[3] ?? '100'))) / 100,
    ...(source ? { source } : {}),
    ...(match[7] ? { evidence: match[7] } : {}),
  }
}

/**
 * Splits an export section into metadata, content, links, and claims. The
 * `**Links:**` / `## Claims` markers match at their LAST exact-line occurrence
 * so entity prose containing those words still parses. `formatVersion` selects
 * the type-value rules (see `parseMarkdownTypeValue`).
 */
const parseSection = (section: string, warnings: string[], formatVersion: number | null): ExportSection | null => {
  const lines = section.split('\n')
  const titleLine = lines[0] ?? ''
  if (!titleLine.startsWith('# ')) {
    warnings.push(`Skipping a section without a "# Name" heading ("${titleLine.slice(0, 40)}…")`)
    return null
  }
  const name = titleLine.slice(2).trim()
  if (name === '') {
    warnings.push('Skipping a section with an empty entity name')
    return null
  }

  let type: Entity['type'] = 'concept'
  let tags: string[] = []
  let createdAt = ''
  let updatedAt = ''
  let sourceUrl = ''
  const descriptionParts: string[] = []
  const contentLines: string[] = []
  const links: ExportSection['links'] = []
  const claims: ExportClaim[] = []

  let linksAt = -1
  let claimsAt = -1
  lines.forEach((line, index) => {
    if (line === MARKDOWN_LINKS_HEADING) linksAt = index
    else if (line === MARKDOWN_CLAIMS_HEADING) claimsAt = index
  })
  const metaEnd = Math.min(
    linksAt === -1 ? lines.length : linksAt,
    claimsAt === -1 ? lines.length : claimsAt,
  )

  // Metadata ends at the blank line between it and the body, so body lines
  // (including "> quote" paragraphs) are never read as description.
  let inMetadata = true
  let metadataSeen = false
  for (let index = 1; index < metaEnd; index += 1) {
    const line = lines[index] ?? ''
    if (inMetadata && line === '') {
      // The title is followed by a blank before any field, and the writer
      // separates the field block from an optional description. Metadata
      // ends only at a blank that comes after a field and before no
      // description line.
      const next = lines.slice(index + 1, metaEnd).find((l) => l !== '')
      if (metadataSeen && !next?.startsWith('> ')) inMetadata = false
      continue
    }
    if (inMetadata) metadataSeen = true
    if (!inMetadata) {
      // Body: never reinterpreted as metadata (a "> " quote paragraph or a
      // line that happens to start with a field marker stays content).
      // The no-body placeholder is still decoration, not content.
      if (line !== MARKDOWN_NO_BODY_PLACEHOLDER) contentLines.push(line)
      continue
    }
    if (line.startsWith(MARKDOWN_TYPE_FIELD)) {
      const raw = line.slice(MARKDOWN_TYPE_FIELD.length)
      const parsed = parseMarkdownTypeValue(raw, formatVersion)
      if (parsed === null) {
        // Unusable at the validation boundary (empty, over-length, or the
        // `all` sentinel): keep the section but fall back visibly.
        if (raw.trim() !== '') {
          warnings.push(`"${name}": unusable type "${raw.trim().slice(0, 40)}" — falling back to "concept"`)
        }
      } else {
        type = parsed
      }
    } else if (line.startsWith(MARKDOWN_TAGS_FIELD)) {
      EXPORT_TAG_PATTERN.lastIndex = 0
      tags = Array.from(line.matchAll(EXPORT_TAG_PATTERN))
        .map((m) => m[1] ?? '')
        .filter((t) => t !== '')
    } else if (line.startsWith(MARKDOWN_CREATED_FIELD)) {
      const parsed = new Date(line.slice(MARKDOWN_CREATED_FIELD.length).trim())
      if (!Number.isNaN(parsed.getTime())) createdAt = parsed.toISOString()
    } else if (line.startsWith(MARKDOWN_UPDATED_FIELD)) {
      const parsed = new Date(line.slice(MARKDOWN_UPDATED_FIELD.length).trim())
      if (!Number.isNaN(parsed.getTime())) updatedAt = parsed.toISOString()
    } else if (line.startsWith('> ')) {
      descriptionParts.push(line.slice(2))
    } else if (line.startsWith(MARKDOWN_SOURCE_FIELD)) {
      // The URL is page data from an untrusted file: re-sanitize on import
      // rather than trusting that the exporter vetted it. Only an absolute
      // URL is kept: sanitizeUrl also allows relative paths, but the
      // persisted EntitySchema requires a URL, and a stored invalid value
      // would make the next hydration refuse the whole library.
      const raw = line.slice(MARKDOWN_SOURCE_FIELD.length).trim()
      const safe = raw === '' ? '' : sanitizeUrl(raw)
      sourceUrl = safe !== '' && URL.canParse(safe) ? safe : ''
    } else if (line === '' || line === MARKDOWN_NO_BODY_PLACEHOLDER) {
      // Export padding and placeholders carry no content.
    } else if (isMetadataLine(line)) {
      // Covered above; kept for exhaustiveness.
    } else {
      contentLines.push(line)
    }
  }

  if (linksAt !== -1) {
    const linksEnd = claimsAt === -1 || claimsAt < linksAt ? lines.length : claimsAt
    for (let index = linksAt + 1; index < linksEnd; index += 1) {
      const linkMatch = (lines[index] ?? '').match(LINK_LINE_PATTERN)
      if (linkMatch) links.push({ targetId: linkMatch[1] ?? '', relation: linkMatch[2] ?? '' })
    }
  }

  if (claimsAt !== -1) {
    for (let index = claimsAt + 1; index < lines.length; index += 1) {
      const line = (lines[index] ?? '').trim()
      if (line === '' || line === MARKDOWN_NO_CLAIMS_PLACEHOLDER) continue
      const claim = parseClaimLine(line)
      if (claim) claims.push(claim)
      else warnings.push(`"${name}": skipping unparseable claim line "${line.slice(0, 60)}"`)
    }
  }

  return {
    name,
    type,
    tags,
    description: descriptionParts.join('\n'),
    content: contentLines.join('\n').trim(),
    createdAt,
    updatedAt,
    sourceUrl,
    links,
    claims,
  }
}

/**
 * Parses a Markdown export file back into entities + claims. Returns
 * `success: false` when the text is not an export file, holds no sections, or
 * stamps an unsupported format version.
 */
export const parseMarkdownExport = (text: string): MarkdownImportResult => {
  if (!isMarkdownExportFile(text)) {
    return { success: false, error: 'Not a Markdown export file (missing export header).' }
  }
  const warnings: string[] = []
  // The header block (everything before the first `---` separator) is the only
  // writer-controlled region, so the format version is read from there —
  // entity prose containing a lookalike line can never forge it.
  const [headerBlock = '', ...sectionChunks] = text.split('\n---\n')
  const formatVersion = readMarkdownExportFormatVersion(headerBlock)
  if (formatVersion !== null && formatVersion !== MARKDOWN_EXPORT_FORMAT_VERSION) {
    return {
      success: false,
      error: `Unsupported Markdown export format version ${formatVersion}: this app reads format version ${MARKDOWN_EXPORT_FORMAT_VERSION} and legacy unversioned exports.`,
    }
  }
  // A `---` horizontal rule inside entity prose splits naively too, so chunks
  // only start a new section when they open with a `# Name` heading — the
  // rest are continuations glued back onto the running section verbatim.
  const rawSections: string[] = []
  for (const chunk of sectionChunks) {
    /** The chunk without the blank padding the exporter wraps sections in. */
    const clean = chunk.replace(/^\n+/, '').replace(/\n+$/, '')
    if (clean.startsWith('# ')) rawSections.push(clean)
    else if (rawSections.length > 0) rawSections[rawSections.length - 1] += `\n---\n${clean}`
    else warnings.push('Skipping export content before the first entity section')
  }
  const nowIso = new Date().toISOString()

  const sections: ExportSection[] = []
  rawSections.forEach((raw) => {
    const section = parseSection(raw, warnings, formatVersion)
    if (section) sections.push(section)
  })
  if (sections.length === 0) {
    return { success: false, error: 'No entity sections found in the Markdown export file.' }
  }

  const drafts: VaultEntityDraft[] = sections.map((section, position) => ({
    id: `import-${position}-${section.name.trim().toLowerCase().replace(/[^a-z0-9]+/gi, '-')}`,
    name: section.name,
    type: section.type,
    description: section.description,
    content: section.content,
    tags: section.tags,
    createdAt: section.createdAt === '' ? nowIso : section.createdAt,
    updatedAt: section.updatedAt === '' ? nowIso : section.updatedAt,
  }))

  // Re-resolve [[wikilinks]] against the section names; exported `**Links:**`
  // targets are matched by name below since ids are library-local.
  const index = buildVaultLinkIndex(drafts)
  const unresolved = new Map<string, string>()
  const linked = drafts.map((draft) => ({
    ...draft,
    content: convertVaultLinks(draft.content, '', index, unresolved),
  }))
  for (const name of unresolved.values()) {
    warnings.push(`"${name}": no matching entity — left as plain text`)
  }

  const entities: Entity[] = linked.map((draft, position) => {
    const section = sections[position] as ExportSection
    // NOTE: `**Links:**` targets are library-local ids, which the Markdown
    // export does not preserve — only `[[Name]]` references in content
    // survive the round-trip (re-resolved above). Named targets that still
    // match are kept as a courtesy; the rest are dropped, not stubbed.
    const links = section.links
      .map((link) => {
        const target =
          linked.find((d) => d.name === link.targetId) ??
          linked.find((d) => d.name.trim().toLowerCase() === link.targetId.trim().toLowerCase())
        return target ? { targetId: target.id, relation: link.relation } : null
      })
      .filter((l): l is { targetId: string; relation: string } => l !== null)
    return {
      id: draft.id,
      name: draft.name,
      type: draft.type,
      description: draft.description,
      content: draft.content,
      tags: draft.tags,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      ...(section.sourceUrl ? { sourceUrl: section.sourceUrl } : {}),
      links,
    }
  })

  const claims: Claim[] = []
  linked.forEach((draft, position) => {
    const section = sections[position] as ExportSection
    for (const claim of section.claims) {
      claims.push({
        id: crypto.randomUUID(),
        entityId: draft.id,
        statement: claim.statement,
        confidence: claim.confidence,
        verification: claim.verification,
        source: claim.source,
        evidence: claim.evidence,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt,
        version: 1,
        editHistory: [],
      })
    }
  })

  return { success: true, entities, claims, stubNames: [], conflicts: [], warnings }
}
