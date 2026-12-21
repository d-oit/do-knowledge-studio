import { describe, expect, it } from 'vitest'
import type { Claim, Entity } from '@/lib/studio/types'
import { buildMentionToken } from '@/lib/editor/mention'
import { buildClaimsByEntityId } from './export-types'
import { EXPORT_DATE_FORMAT, buildMarkdownExport } from './export-helpers'
import { escapeHtml } from '@/lib/security'
import { renderTokensAsWikilinks } from '@/lib/editor/wikilinks'
import { isMarkdownExportFile, parseMarkdownExport } from '@/lib/import/markdown-export-parse'
import { MARKDOWN_EXPORT_FORMAT_VERSION } from '@/lib/export/markdown-grammar'

/** Seed library exercising metadata, wikilinked content, and every claim shape. */
const seedEntities = (): Entity[] => [
  {
    id: 'e-atlas',
    name: 'Atlas',
    type: 'project',
    description: 'Mapping the unknown.',
    content: `Hub note referencing ${buildMentionToken('e-boreal', 'Boreal')} and a rule:\n---\nkept as prose.`,
    tags: ['maps', 'q4'],
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-02T00:00:00.000Z',
    links: [{ targetId: 'e-boreal', relation: 'explores' }],
  },
  {
    id: 'e-boreal',
    name: 'Boreal',
    type: 'note',
    description: '',
    content: '',
    sourceUrl: 'https://example.com/boreal',
    tags: [],
    createdAt: '2026-08-03T00:00:00.000Z',
    updatedAt: '2026-08-03T00:00:00.000Z',
    links: [],
  },
]

const seedClaims = (): Claim[] => [
  {
    id: 'c-1',
    entityId: 'e-atlas',
    statement: 'The northern passage stays open year-round',
    confidence: 0.9,
    verification: 'verified',
    source: 'field log',
    evidence: 'three crossings in January',
    createdAt: '2026-08-04T00:00:00.000Z',
    updatedAt: '2026-08-04T00:00:00.000Z',
    version: 1,
    editHistory: [],
  },
  {
    id: 'c-2',
    entityId: 'e-atlas',
    statement: 'Supplies arrive weekly',
    confidence: 0.5,
    verification: 'unverified',
    createdAt: '2026-08-04T00:00:00.000Z',
    updatedAt: '2026-08-04T00:00:00.000Z',
    version: 1,
    editHistory: [],
  },
]

describe('Markdown export round-trip', () => {
  it('restores names, tags, descriptions, content links, and claims', () => {
    const exported = buildMarkdownExport(seedEntities(), seedClaims())
    expect(isMarkdownExportFile(exported)).toBe(true)

    const result = parseMarkdownExport(exported)
    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)

    expect(result.entities).toHaveLength(2)
    const atlas = result.entities.find((e) => e.name === 'Atlas')
    const boreal = result.entities.find((e) => e.name === 'Boreal')
    expect(atlas?.type).toBe('project')
    expect(atlas?.tags).toEqual(['maps', 'q4'])
    expect(atlas?.description).toBe('Mapping the unknown.')
    expect(atlas?.createdAt).toBe('2026-08-01T00:00:00.000Z')
    // The `---` rule inside prose survives instead of splitting the section.
    expect(atlas?.content).toContain('---\nkept as prose.')
    // The [[Boreal]] reference re-resolves against the re-imported id.
    expect(atlas?.content).toContain(`dks://entity/${boreal?.id}`)
    expect(atlas?.content).not.toContain('[[')
    expect(boreal?.content).toBe('')

    expect(result.claims).toHaveLength(2)
    const passage = result.claims.find((c) => c.statement.includes('northern passage'))
    expect(passage).toMatchObject({
      confidence: 0.9,
      verification: 'verified',
      source: 'field log',
      evidence: 'three crossings in January',
      entityId: atlas?.id,
    })
    expect(result.claims.find((c) => c.statement.includes('Supplies'))).toMatchObject({
      confidence: 0.5,
      verification: 'unverified',
    })
  })

  const reimport = (entities: Entity[], claims: Claim[] = []) => {
    const result = parseMarkdownExport(buildMarkdownExport(entities, claims))
    if (!result.success) throw new Error(result.error)
    return result
  }

  it('round-trips every stored entity type, built-in and custom (plan 264 #17)', () => {
    const types = ['note', 'concept', 'person', 'project', 'Q&A', 'custom-protocol'] as const
    const entities = types.map((type, index) => ({
      ...seedEntities()[0],
      id: `e-${index}`,
      name: `Type ${index}`,
      type,
      content: '',
      links: [],
    }))

    const result = reimport(entities)

    expect(result.entities.map((e) => e.type)).toEqual([...types])
  })

  it('round-trips type characters that Markdown escaping rewrites', () => {
    const entity = { ...seedEntities()[0], name: 'Ampersand', type: 'a&b<c>"d\'e', content: '' }
    const result = reimport([entity])
    expect(result.entities[0]?.type).toBe('a&b<c>"d\'e')
  })

  it('preserves the source URL across the round-trip', () => {
    const result = reimport([
      { ...seedEntities()[0], name: 'Sourced', sourceUrl: 'https://example.com/boreal?q=1&r=2' },
    ])
    expect(result.entities[0]?.sourceUrl).toBe('https://example.com/boreal?q=1&r=2')
  })

  it('keeps description and body content in their own fields', () => {
    const result = reimport([
      {
        ...seedEntities()[0],
        name: 'Layered',
        description: 'First line\nSecond line',
        content: 'Paragraph one\n\n> a quoted body line\n\nParagraph two',
      },
    ])
    const entity = result.entities[0]
    expect(entity?.description).toBe('First line\nSecond line')
    expect(entity?.content).toContain('Paragraph one')
    expect(entity?.content).toContain('> a quoted body line')
    expect(entity?.content).toContain('Paragraph two')
    expect(entity?.content).toContain('\n\n')
  })

  it('keeps a body that starts with a blockquote out of the description (plan 264 review)', () => {
    // The body is separated from the metadata by a blank line of its own;
    // a leading "> " there is body text, not a description.
    const withoutDescription = reimport([
      { ...seedEntities()[0], name: 'Quoted body', description: '', content: '> quoted body' },
    ])
    expect(withoutDescription.entities[0]?.description).toBe('')
    expect(withoutDescription.entities[0]?.content).toContain('> quoted body')

    const withDescription = reimport([
      {
        ...seedEntities()[0],
        name: 'Both',
        description: 'A real description',
        content: '> quoted body\n\nParagraph',
      },
    ])
    expect(withDescription.entities[0]?.description).toBe('A real description')
    expect(withDescription.entities[0]?.content).toContain('> quoted body')
    expect(withDescription.entities[0]?.content).toContain('Paragraph')
  })

  it('rejects non-export Markdown and exports without sections', () => {
    expect(parseMarkdownExport('# Just a note\n').success).toBe(false)
    expect(parseMarkdownExport('# DO Knowledge Studio — export\nno sections here\n').success).toBe(false)
  })

  it('warns on unparseable claim lines instead of failing', () => {
    const exported = buildMarkdownExport(seedEntities(), seedClaims()).replace(
      '- [verified] The northern passage',
      '- [bogus] The northern passage',
    )
    const result = parseMarkdownExport(exported)
    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    expect(result.claims).toHaveLength(1)
    expect(result.warnings.some((w) => w.includes('unparseable claim'))).toBe(true)
  })
})

/** An entity whose only interesting field is its type. */
const entityWithType = (type: string): Entity => ({
  id: 'e-typed',
  name: 'Typed Entity',
  type,
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  links: [],
})

/** Reads the single parsed entity out of a successful import result. */
const importOne = (exported: string): Entity => {
  const result = parseMarkdownExport(exported)
  expect(result.success).toBe(true)
  if (!result.success) throw new Error(result.error)
  expect(result.entities).toHaveLength(1)
  return result.entities[0] as Entity
}

describe('Markdown export type names (#1398)', () => {
  it.each([
    ['Q&A', 'a plain ampersand'],
    ['Q&amp;A', 'literal entity text as the name'],
    ['a<b>c', 'angle brackets'],
    ['say "hi"', 'double quotes'],
    ["it's", 'single quote'],
    ['Résumé & Café ☕', 'unicode'],
  ])('round-trips the custom type %j (%s)', (type) => {
    const exported = buildMarkdownExport([entityWithType(type)], [])
    // The writer emits the name verbatim — the Markdown file stays readable.
    expect(exported).toContain(`**Type:** ${type}  `)
    const parsed = importOne(exported)
    expect(parsed.type).toBe(type)
  })

  it.each(['note', 'concept', 'person', 'project'])(
    'round-trips the built-in type %s',
    (type) => {
      const parsed = importOne(buildMarkdownExport([entityWithType(type)], []))
      expect(parsed.type).toBe(type)
    },
  )

  it('never HTML-escapes the Markdown type line', () => {
    const exported = buildMarkdownExport([entityWithType('Q&A')], [])
    expect(exported).toContain('**Type:** Q&A')
    expect(exported).not.toContain('Q&amp;')
  })

  it('stamps the export format version into the header block', () => {
    const exported = buildMarkdownExport(seedEntities(), seedClaims())
    expect(exported).toContain(`Export format: ${MARKDOWN_EXPORT_FORMAT_VERSION}`)
  })

  it('rejects an unsupported future format version', () => {
    const exported = buildMarkdownExport(seedEntities(), seedClaims()).replace(
      `Export format: ${MARKDOWN_EXPORT_FORMAT_VERSION}`,
      'Export format: 99',
    )
    const result = parseMarkdownExport(exported)
    expect(result.success).toBe(false)
    if (!result.success) expect(result.error).toContain('99')
  })

  it('ignores format-version lines inside entity content', () => {
    const entity: Entity = {
      ...entityWithType('note'),
      name: 'Sneaky Prose',
      content: 'Export format: 99\nplain line',
    }
    const parsed = importOne(buildMarkdownExport([entity], []))
    expect(parsed.type).toBe('note')
    expect(parsed.content).toContain('Export format: 99')
  })

  it('round-trips multiline content containing markup characters', () => {
    const entity: Entity = {
      ...entityWithType('note'),
      name: 'Rich Body',
      content: 'Line one & <b>bold</b>\nLine "two" with \'quotes\'\nLine three — café ☕',
    }
    const parsed = importOne(buildMarkdownExport([entity], []))
    expect(parsed.content).toBe(entity.content)
  })
})

/**
 * Byte-for-byte replica of the pre-#1398 `buildMarkdownExport` (the writer as
 * it shipped before the shared grammar existed), used to generate legacy
 * fixtures. Verified against the real pre-fix writer before the fix landed;
 * only the locale-dependent timestamp line differs by construction, and the
 * parser never reads it.
 */
const legacyBuildMarkdownExport = (entities: Entity[], claims: Claim[]): string => {
  const claimsByEntity = buildClaimsByEntityId(claims)
  const parts: string[] = []
  parts.push('# DO Knowledge Studio — export\n')
  parts.push(`Exported ${EXPORT_DATE_FORMAT.format(new Date())}. ${entities.length} entities, ${claims.length} claims.\n`)
  for (const e of entities) {
    const tags = e.tags.length ? e.tags.map((t) => `#${t}`).join('  ') : '—'
    const created = e.createdAt ? new Date(e.createdAt).toISOString().slice(0, 10) : '—'
    const updated = e.updatedAt ? new Date(e.updatedAt).toISOString().slice(0, 10) : '—'
    const links = e.links.length
      ? e.links.map((l) => `- → ${l.targetId} — ${l.relation}`).join('\n')
      : '—'

    parts.push('\n---\n')
    parts.push(`# ${e.name}\n`)
    const safeType = escapeHtml(e.type)
    parts.push(`**Type:** ${safeType.charAt(0).toUpperCase() + safeType.slice(1)}  `)
    parts.push(`**Tags:** ${tags}  `)
    parts.push(`**Created:** ${created}  `)
    parts.push(`**Updated:** ${updated}\n`)
    if (e.description) parts.push(`> ${e.description}\n`)
    const exportableContent = e.content ? renderTokensAsWikilinks(e.content, entities) : '_(no body content)_'
    parts.push(`\n${exportableContent}\n`)
    parts.push(`\n**Links:**\n${links}\n`)

    const entityClaims = claimsByEntity.get(e.id) ?? []
    if (entityClaims.length) {
      parts.push('\n## Claims\n')
      for (const c of entityClaims) {
        const pct = Math.round(c.confidence * 100)
        const src = c.source ? `, source: ${c.source}` : ''
        const ev = c.evidence ? ` — _${c.evidence}_` : ''
        parts.push(`- [${c.verification}] ${c.statement} (confidence: ${pct}%${src})${ev}`)
      }
    } else {
      parts.push('\n## Claims\n_(none)_')
    }
    parts.push('')
  }
  return parts.join('\n')
}

/** Legacy fixture entities: every escaping hazard the old writer produced. */
const legacyEntities = (): Entity[] => [
  { ...entityWithType('Q&A'), name: 'Ampersand Type' },
  { ...entityWithType('Q&amp;A'), name: 'Literal Entity Type' },
  { ...entityWithType('&lt;'), name: 'Literal Angle Type' },
  { ...entityWithType('project'), name: 'Builtin Project' },
]

describe('legacy Markdown exports (pre-format-2)', () => {
  it('decodes the entities the legacy writer emitted in the Type line', () => {
    const exported = legacyBuildMarkdownExport(legacyEntities(), [])
    // The legacy bytes really are escaped, capitalized, and version-less.
    expect(exported).toContain('**Type:** Q&amp;A  ')
    expect(exported).toContain('**Type:** Q&amp;amp;A  ')
    expect(exported).toContain('**Type:** &amp;lt;  ')
    expect(exported).toContain('**Type:** Project  ')
    expect(exported).not.toContain('Export format:')

    const result = parseMarkdownExport(exported)
    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    const typeByName = new Map(result.entities.map((e) => [e.name, e.type]))
    expect(typeByName.get('Ampersand Type')).toBe('Q&A')
    // Decoded exactly once: the legacy file for a type literally named
    // `Q&amp;A` stores `Q&amp;amp;A`, which must not collapse to `Q&A`.
    expect(typeByName.get('Literal Entity Type')).toBe('Q&amp;A')
    // Single pass: `&amp;lt;` is the legacy encoding of the literal `&lt;`,
    // never of `<`.
    expect(typeByName.get('Literal Angle Type')).toBe('&lt;')
    // The legacy writer capitalized built-ins; the reader matches them
    // case-insensitively.
    expect(typeByName.get('Builtin Project')).toBe('project')
  })

  it('keeps every other legacy field readable', () => {
    const entities: Entity[] = [
      {
        ...entityWithType('project'),
        name: 'Atlas',
        description: 'Mapping the unknown.',
        content: 'Kept as prose.',
        tags: ['maps', 'q4'],
      },
    ]
    const claims: Claim[] = [
      {
        id: 'c-1',
        entityId: 'e-typed',
        statement: 'The northern passage stays open',
        confidence: 0.9,
        verification: 'verified',
        source: 'field log',
        evidence: 'three crossings',
        createdAt: '2026-08-04T00:00:00.000Z',
        updatedAt: '2026-08-04T00:00:00.000Z',
        version: 1,
        editHistory: [],
      },
    ]
    const result = parseMarkdownExport(legacyBuildMarkdownExport(entities, claims))
    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    expect(result.entities[0]?.name).toBe('Atlas')
    expect(result.entities[0]?.type).toBe('project')
    expect(result.entities[0]?.tags).toEqual(['maps', 'q4'])
    expect(result.entities[0]?.description).toBe('Mapping the unknown.')
    expect(result.entities[0]?.content).toBe('Kept as prose.')
    expect(result.claims[0]).toMatchObject({
      statement: 'The northern passage stays open',
      confidence: 0.9,
      verification: 'verified',
      source: 'field log',
      evidence: 'three crossings',
    })
  })

  it('falls back with a warning when a legacy type is unusable', () => {
    // 65 characters: one past the stored-type limit the schema enforces.
    const exported = legacyBuildMarkdownExport([entityWithType('x'.repeat(65))], [])
    const result = parseMarkdownExport(exported)
    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    expect(result.entities[0]?.type).toBe('concept')
    expect(result.warnings.some((w) => w.includes('unusable type'))).toBe(true)
  })
})
