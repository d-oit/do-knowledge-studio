import { describe, expect, it } from 'vitest'
import {
  MARKDOWN_EXPORT_FORMAT_VERSION,
  formatMarkdownTypeValue,
  markdownExportFormatLine,
  parseMarkdownTypeValue,
  readMarkdownExportFormatVersion,
} from './markdown-grammar'

describe('formatMarkdownTypeValue', () => {
  it('writes the type verbatim — Markdown is not an HTML sink', () => {
    expect(formatMarkdownTypeValue('Q&A')).toBe('Q&A')
    expect(formatMarkdownTypeValue('Q&amp;A')).toBe('Q&amp;A')
    expect(formatMarkdownTypeValue('a<b>c')).toBe('a<b>c')
    expect(formatMarkdownTypeValue('say "hi"')).toBe('say "hi"')
    expect(formatMarkdownTypeValue("it's")).toBe("it's")
    expect(formatMarkdownTypeValue('Résumé & Café ☕')).toBe('Résumé & Café ☕')
    expect(formatMarkdownTypeValue('roadmap')).toBe('roadmap')
  })

  it('keeps the value single-line so it cannot break the grammar', () => {
    expect(formatMarkdownTypeValue('a\nb')).toBe('a b')
    expect(formatMarkdownTypeValue('a\r\nb')).toBe('a b')
    expect(formatMarkdownTypeValue('a\rb')).toBe('a b')
  })
})

describe('parseMarkdownTypeValue (format version 2)', () => {
  it('reads current exports verbatim, trimming only the grammar padding', () => {
    expect(parseMarkdownTypeValue('Q&A', MARKDOWN_EXPORT_FORMAT_VERSION)).toBe('Q&A')
    expect(parseMarkdownTypeValue('Q&amp;A', MARKDOWN_EXPORT_FORMAT_VERSION)).toBe('Q&amp;A')
    expect(parseMarkdownTypeValue(' project ', MARKDOWN_EXPORT_FORMAT_VERSION)).toBe('project')
  })

  it('matches built-ins exactly so case variants stay custom types', () => {
    expect(parseMarkdownTypeValue('project', MARKDOWN_EXPORT_FORMAT_VERSION)).toBe('project')
    expect(parseMarkdownTypeValue('Project', MARKDOWN_EXPORT_FORMAT_VERSION)).toBe('Project')
    expect(parseMarkdownTypeValue('NOTE', MARKDOWN_EXPORT_FORMAT_VERSION)).toBe('NOTE')
  })

  it('rejects values the stored-type schema refuses', () => {
    expect(parseMarkdownTypeValue('', MARKDOWN_EXPORT_FORMAT_VERSION)).toBeNull()
    expect(parseMarkdownTypeValue('   ', MARKDOWN_EXPORT_FORMAT_VERSION)).toBeNull()
    expect(parseMarkdownTypeValue('x'.repeat(65), MARKDOWN_EXPORT_FORMAT_VERSION)).toBeNull()
    expect(parseMarkdownTypeValue('all', MARKDOWN_EXPORT_FORMAT_VERSION)).toBeNull()
  })
})

describe('parseMarkdownTypeValue (legacy, unversioned)', () => {
  it('decodes the exact entity set the legacy writer emitted', () => {
    expect(parseMarkdownTypeValue('Q&amp;A', null)).toBe('Q&A')
    expect(parseMarkdownTypeValue('&lt;tag&gt;', null)).toBe('<tag>')
    expect(parseMarkdownTypeValue('&quot;q&quot;', null)).toBe('"q"')
    expect(parseMarkdownTypeValue("it&#39;s", null)).toBe("it's")
  })

  it('decodes exactly once so literal entity text survives', () => {
    // `&amp;amp;` is the legacy encoding of a type literally named `&amp;`.
    expect(parseMarkdownTypeValue('&amp;amp;', null)).toBe('&amp;')
    // `&amp;lt;` is the legacy encoding of the literal text `&lt;`, never `<`.
    expect(parseMarkdownTypeValue('&amp;lt;', null)).toBe('&lt;')
    expect(parseMarkdownTypeValue('&amp;gt;', null)).toBe('&gt;')
  })

  it('matches legacy built-ins case-insensitively (the old writer capitalized)', () => {
    expect(parseMarkdownTypeValue('Project', null)).toBe('project')
    expect(parseMarkdownTypeValue('NOTE', null)).toBe('note')
    expect(parseMarkdownTypeValue('concept', null)).toBe('concept')
  })

  it('still refuses values the stored-type schema rejects', () => {
    expect(parseMarkdownTypeValue('', null)).toBeNull()
    expect(parseMarkdownTypeValue('x'.repeat(65), null)).toBeNull()
  })
})

describe('format version line', () => {
  it('stamps the current version', () => {
    expect(markdownExportFormatLine()).toBe(`Export format: ${MARKDOWN_EXPORT_FORMAT_VERSION}`)
  })

  it('reads the version back from the header block', () => {
    const headerBlock = '# DO Knowledge Studio — export\n\nExport format: 2\nExported earlier.\n'
    expect(readMarkdownExportFormatVersion(headerBlock)).toBe(MARKDOWN_EXPORT_FORMAT_VERSION)
  })

  it('returns null for legacy exports without the line', () => {
    expect(readMarkdownExportFormatVersion('# DO Knowledge Studio — export\n\nExported earlier.\n')).toBeNull()
    expect(readMarkdownExportFormatVersion('')).toBeNull()
  })

  it('treats a malformed version value as absent (legacy fallback)', () => {
    expect(readMarkdownExportFormatVersion('Export format: abc\n')).toBeNull()
    // A numeric PREFIX ("2junk") is malformed, not version 2: parseInt would
    // silently read a hand-mangled file under the current rules (PR #1411
    // review). The whole value must be digits; anything else is legacy.
    expect(readMarkdownExportFormatVersion('Export format: 2junk\n')).toBeNull()
    expect(readMarkdownExportFormatVersion('Export format: 02\n')).toBe(2)
  })

  it('does not match the stats line', () => {
    expect(readMarkdownExportFormatVersion('Exported Dec 18, 2026, 8:07 PM. 3 entities, 0 claims.\n')).toBeNull()
  })
})
