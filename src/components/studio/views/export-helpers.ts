import { pruneDanglingCanvasRefs } from '@/lib/studio/canvas-refs'
import { renderTokensAsWikilinks } from '@/lib/editor/wikilinks'
import type { Entity, Claim } from '@/lib/studio/types'
import { validateImportPayload } from '@/lib/studio/schema'
import { escapeHtml, sanitizeUrl } from '@/lib/security'
import { EXPORT_COLORS, tint } from '@/lib/export/export-theme'
import {
  MARKDOWN_EXPORT_HEADER,
  MARKDOWN_TYPE_FIELD,
  formatMarkdownTypeValue,
  markdownExportFormatLine,
} from '@/lib/export/markdown-grammar'
import { EXPORT_SCHEMA_VERSION, MAX_IMPORT_BYTES } from '@/lib/studio/constants'
import { buildClaimsByEntityId, type ExportOptions, type ImportResult } from './export-types'

/** Reject oversized import payloads before parsing. Returns an error message or null. */
export const checkImportSize = (sizeBytes: number): string | null => {
  if (sizeBytes > MAX_IMPORT_BYTES) {
    return `File is ${(sizeBytes / (1024 * 1024)).toFixed(1)} MiB; limit is ${(MAX_IMPORT_BYTES / (1024 * 1024)).toFixed(0)} MiB.`
  }
  return null
}

/**
 * Sanitizes a URL for embedding inside exported *markup* (Markdown/HTML text).
 * `sanitizeUrl` only vets the protocol — a value such as
 * `https://example.test/<script>alert(1)</script>` would otherwise reach the
 * output verbatim. Angle brackets are percent-encoded, which keeps the URL
 * resolvable (unlike HTML-entity escaping, which would corrupt query strings)
 * while making raw-tag injection impossible.
 *
 * Returns `null` when the URL is unsafe or empty (nothing should be emitted).
 */
const sanitizeExportUrl = (url: string): string | null => {
  const safe = sanitizeUrl(url)
  if (safe === '') return null
  return safe.replace(/</g, '%3C').replace(/>/g, '%3E')
}

/** Builds a JSON export string including graph, mind map, links, and tags. */
export const buildJsonExport = (
  entities: Entity[],
  claims: Claim[],
  options?: ExportOptions,
): string => {
  const canvas = pruneDanglingCanvasRefs(
    { graph: options?.graph, mindMap: options?.mindMap, links: options?.links },
    new Set(entities.map((entity) => entity.id)),
  )
  const payload = {
    version: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    entities,
    claims,
    ...(canvas.graph && { graph: canvas.graph }),
    ...(canvas.mindMap && { mindMap: canvas.mindMap }),
    ...(canvas.links && { links: canvas.links }),
    ...(options?.tags && { tags: options.tags }),
  }
  return JSON.stringify(payload, null, 2)
}

/** Shared locale-sensitive export timestamp formatter. */
export const EXPORT_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

/** Builds a Markdown export string with every entity and its claims. */
export const buildMarkdownExport = (entities: Entity[], claims: Claim[]): string => {
  const claimsByEntity = buildClaimsByEntityId(claims)
  const parts: string[] = []
  // The grammar (header, format version, field markers, type-value encoding)
  // lives in `@/lib/export/markdown-grammar` — the single source of truth
  // shared with the reader (#1398).
  parts.push(`${MARKDOWN_EXPORT_HEADER}\n`)
  parts.push(`${markdownExportFormatLine()}\nExported ${EXPORT_DATE_FORMAT.format(new Date())}. ${entities.length} entities, ${claims.length} claims.\n`)
  for (const e of entities) {
    const tags = e.tags.length ? e.tags.map((t) => `#${t}`).join('  ') : '—'
    const created = e.createdAt ? new Date(e.createdAt).toISOString().slice(0, 10) : '—'
    const updated = e.updatedAt ? new Date(e.updatedAt).toISOString().slice(0, 10) : '—'
    const links = e.links.length
      ? e.links.map((l) => `- → ${l.targetId} — ${l.relation}`).join('\n')
      : '—'

    parts.push('\n---\n')
    parts.push(`# ${e.name}\n`)
    // Markdown is plain text, not an HTML sink: the type value is written
    // verbatim (single-line) so `Q&A` survives the round trip. The HTML
    // export below keeps `escapeHtml` — that sink must escape.
    parts.push(`${MARKDOWN_TYPE_FIELD} ${formatMarkdownTypeValue(e.type)}  `)
    parts.push(`**Tags:** ${tags}  `)
    if (e.sourceUrl) {
      const safeUrl = sanitizeExportUrl(e.sourceUrl)
      if (safeUrl) parts.push(`**Source:** ${safeUrl}  `)
    }
    parts.push(`**Created:** ${created}  `)
    parts.push(`**Updated:** ${updated}\n`)
    // One "> " line per description line: a raw newline inside a single
    // quote line would turn the rest of the description into body content.
    if (e.description) {
      parts.push(`${e.description.split('\n').map((line) => `> ${line}`).join('\n')}\n`)
    }
    // Mention tokens export as [[Name]] wikilinks (#1055): portable across
    // Obsidian/Logseq/Roam, and re-importable via the wikilink resolver.
    const exportableContent = e.content ? renderTokensAsWikilinks(e.content, entities) : '_(no body content)_'
    // The blank line is the metadata/body boundary the importer relies on.
    parts.push(`\n${exportableContent}\n`)
    parts.push(`\n**Links:**\n${links}\n`)

    const entityClaims = claimsByEntity.get(e.id) ?? []
    if (entityClaims.length) {
      parts.push('\n## Claims\n')
      for (const c of entityClaims) {
        const pct = Math.round(c.confidence * 100)
        const src = c.source ? `, source: ${c.source}` : ''
        const ev = c.evidence ? ` — _${c.evidence}_` : ''
        parts.push(
          `- [${c.verification}] ${c.statement} (confidence: ${pct}%${src})${ev}`,
        )
      }
    } else {
      parts.push('\n## Claims\n_(none)_')
    }
    parts.push('')
  }
  return parts.join('\n')
}

/** Builds a self-contained HTML export page (with CSP) for all entities. */
export const buildHtmlExport = (entities: Entity[], claims: Claim[]): string => {
  const claimsByEntity = buildClaimsByEntityId(claims)
  const rows = entities
    .map((e) => {
      const entityClaims = claimsByEntity.get(e.id) ?? []
      const claimsHtml = entityClaims.length
        ? `<ul class="claims">${entityClaims
            .map(
              (c) =>
                `<li><span class="v ${escapeHtml(c.verification)}">${escapeHtml(
                  c.verification,
                )}</span> ${escapeHtml(
                  c.statement,
                )} <span class="meta">(${Math.round(c.confidence * 100)}%)</span></li>`,
            )
            .join('')}</ul>`
        : '<p class="meta">No claims.</p>'
      const rawSource = e.sourceUrl
      const safeSource = rawSource ? sanitizeUrl(rawSource) : ''
      const sourceHtml =
        rawSource && safeSource
          ? `<p class="meta">Source: <a href="${escapeHtml(safeSource)}">${escapeHtml(
              rawSource,
            )}</a></p>`
          : ''
      return `<article>
  <header>
    <span class="type ${escapeHtml(e.type)}">${escapeHtml(e.type)}</span>
    <h2>${escapeHtml(e.name)}</h2>
    <p class="meta">${e.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}</p>
    ${sourceHtml}
  </header>
  <p class="desc">${escapeHtml(e.description)}</p>
  <pre class="content">${escapeHtml(e.content)}</pre>
  <h3>Claims</h3>
  ${claimsHtml}
</article>`
    })
    .join('\n')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none';" />
  <title>DO Knowledge Studio export</title>
  <style>
    :root { color-scheme: light dark; }
    body { font: 16px/1.6 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 760px; margin: 0 auto; padding: 2rem; color: ${EXPORT_COLORS.ink}; background: ${EXPORT_COLORS.paper}; }
    h1 { font-family: Georgia, serif; }
    article { border-top: 1px solid ${EXPORT_COLORS.border}; padding: 1.5rem 0; }
    article header h2 { font-family: Georgia, serif; margin: 0.4rem 0; font-size: 1.4rem; }
    .type { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; background: ${tint(EXPORT_COLORS.saffron)}; color: ${EXPORT_COLORS.saffronDeep}; }
    .type.note { background: ${tint(EXPORT_COLORS.sky)}; color: ${EXPORT_COLORS.skyDeep}; }
    .type.concept { background: ${tint(EXPORT_COLORS.saffron)}; color: ${EXPORT_COLORS.saffronDeep}; }
    .type.person { background: ${tint(EXPORT_COLORS.clay)}; color: ${EXPORT_COLORS.clayDeep}; }
    .type.project { background: ${tint(EXPORT_COLORS.sage)}; color: ${EXPORT_COLORS.sageDeep}; }
    .desc { color: ${EXPORT_COLORS.inkMute}; }
    .content { white-space: pre-wrap; word-wrap: break-word; background: ${EXPORT_COLORS.paperSunken}; padding: 0.75rem 1rem; border-radius: 6px; }
    .claims { padding-left: 1.2rem; }
    .claims .v { font-size: 10px; padding: 1px 6px; border-radius: 4px; margin-right: 6px; text-transform: uppercase; letter-spacing: 0.06em; }
    .claims .v.verified { background: ${tint(EXPORT_COLORS.verified)}; color: ${EXPORT_COLORS.verified}; }
    .claims .v.disputed { background: ${tint(EXPORT_COLORS.disputed)}; color: ${EXPORT_COLORS.disputed}; }
    .claims .v.unverified { background: ${EXPORT_COLORS.border}; color: ${EXPORT_COLORS.unverified}; }
    .meta { color: ${EXPORT_COLORS.inkMute}; font-size: 12px; }
  </style>
</head>
<body>
  <h1>DO Knowledge Studio — export</h1>
  <p class="meta">Exported ${EXPORT_DATE_FORMAT.format(new Date())}. ${entities.length} entities, ${claims.length} claims.</p>
  ${rows}
</body>
</html>`
}

/** Top-level fields in the flat JSON export format emitted by released v1 builds. */
const LEGACY_VERSIONLESS_EXPORT_FIELDS: Record<string, true> = {
  entities: true,
  claims: true,
  exportedAt: true,
  graph: true,
  mindMap: true,
  links: true,
  tags: true,
}

/**
 * Recognizes only the historical flat export shape. Unknown keys, nested
 * persistence envelopes, and malformed optional fields remain unsupported.
 */
const isRecognizedVersionlessExport = (root: Record<string, unknown>): boolean => {
  if (Object.hasOwn(root, 'version') || !Array.isArray(root.entities)) return false
  if (!Array.isArray(root.claims) || typeof root.exportedAt !== 'string') return false
  return Object.keys(root).every((field) => Object.hasOwn(LEGACY_VERSIONLESS_EXPORT_FIELDS, field))
}

/** Parses and validates an imported JSON export file. */
export const parseImportFile = (text: string): ImportResult => {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { success: false, errors: [{ path: 'root', message: 'File is not valid JSON.' }] }
  }
  if (!data || typeof data !== 'object') {
    return { success: false, errors: [{ path: 'root', message: 'JSON root must be an object.' }] }
  }

  const root = data as Record<string, unknown>
  let version: number
  if (typeof root.version === 'number') {
    version = root.version
  } else if (isRecognizedVersionlessExport(root)) {
    version = EXPORT_SCHEMA_VERSION
  } else {
    return {
      success: false,
      errors: [{ path: 'version', message: 'Missing or invalid version: only the recognized flat version-less v1 export format is supported.' }],
    }
  }
  if (version !== EXPORT_SCHEMA_VERSION) {
    return { success: false, errors: [{ path: 'version', message: `Unsupported version ${String(version)}: this app reads version ${String(EXPORT_SCHEMA_VERSION)}.` }] }
  }
  const payload = {
    version,
    exportedAt: typeof root.exportedAt === 'string' ? root.exportedAt : new Date().toISOString(),
    entities: root.entities ?? [],
    claims: root.claims ?? [],
    graph: root.graph,
    mindMap: root.mindMap,
    links: root.links,
    tags: root.tags,
  }

  const result = validateImportPayload(payload)
  if (!result.success) {
    return { success: false, errors: result.errors }
  }

  const { entities, claims, graph, mindMap, links, tags } = result.data
  if (entities.length === 0) {
    return { success: false, errors: [{ path: 'entities', message: 'No valid entities found in file.' }] }
  }

  const entityIds = new Set(entities.map((e) => e.id))
  const orphanedClaims = claims.filter((c) => !entityIds.has(c.entityId))
  if (orphanedClaims.length > 0) {
    return {
      success: false,
      errors: orphanedClaims.map((c) => ({
        path: `claims[${c.id}]`,
        message: `Claim references non-existent entity "${c.entityId}".`,
      })),
    }
  }

  return { success: true, entities, claims, version, graph, mindMap, links, tags }
}
