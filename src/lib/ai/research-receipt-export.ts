/**
 * Export, import, and redaction-agnostic serialization of research receipts
 * (#1459, Plan 300).
 *
 * Split from `research-receipt.ts` to keep both files inside the repository's
 * file-size budget. Everything here is pure and offline: exporting or replaying
 * a receipt never refetches a source, and an imported file is validated with
 * the receipt schema before anything reads it. An unknown format or format
 * version is rejected by name rather than defaulted to the current shape.
 */

import { neutralizeUntrustedMarkers } from './research'
import {
  ResearchReceiptSchema,
  countSourcesByStatus,
  type ResearchReceipt,
  type ResearchReceiptParse,
  type ResearchSourceReceipt,
} from './research-receipt'
import { z } from 'zod'

/** Format marker of an exported receipt file. */
export const RESEARCH_RECEIPT_EXPORT_FORMAT = 'dks-research-receipt'
/** Version of the export envelope. */
export const RESEARCH_RECEIPT_EXPORT_VERSION = 1
/** Validates the envelope of an exported receipt file. */
const ResearchReceiptEnvelopeSchema = z.object({
  format: z.literal(RESEARCH_RECEIPT_EXPORT_FORMAT),
  formatVersion: z.literal(RESEARCH_RECEIPT_EXPORT_VERSION),
  exportedAt: z.string(),
  receipt: ResearchReceiptSchema,
})

/** Serializes a receipt to a versioned JSON envelope. */
export const receiptToJson = (receipt: ResearchReceipt): string =>
  JSON.stringify(
    {
      format: RESEARCH_RECEIPT_EXPORT_FORMAT,
      formatVersion: RESEARCH_RECEIPT_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      receipt,
    },
    null,
    2,
  )

/** One human-readable line per source status, for the Markdown export. */
const sourceStatusLabel = (source: ResearchSourceReceipt): string => {
  if (source.status !== 'fetched') {
    return `${source.status}${source.reason === '' ? '' : ` — ${source.reason}`}`
  }
  if (source.contextIncluded) {
    return source.providerDisclosed
      ? 'fetched · excerpt sent to the provider'
      : 'fetched · excerpt used locally only'
  }
  return 'fetched · inspected locally only'
}

/**
 * Serializes a receipt to reviewable Markdown. Page-controlled text (title,
 * excerpt, reason) is neutralized so pasting a receipt into a prompt cannot
 * close or reopen the untrusted-data block.
 */
export const receiptToMarkdown = (receipt: ResearchReceipt): string => {
  const counts = countSourcesByStatus(receipt)
  const header = [
    `# Research receipt ${receipt.id}`,
    '',
    `- Query: ${receipt.query}`,
    `- Provider: ${receipt.provider}`,
    `- Recorded: ${receipt.createdAt}`,
    `- Excerpts retained: ${receipt.retainExcerpts ? 'yes' : 'no'}`,
    `- Redacted: ${receipt.redacted ? 'yes' : 'no'}`,
    `- Sources: ${receipt.sources.length} (fetched ${counts.fetched}, failed ${counts.failed}, refused ${counts.refused}, discovered ${counts.discovered})`,
    `- In the prompt: ${counts.contextIncluded} · sent to the provider: ${counts.providerDisclosed}`,
  ].join('\n')
  const body = receipt.sources
    .map((source) => {
      const lines = [
        `## ${source.title === '' ? source.url : source.title}`,
        '',
        `- URL: ${source.url}`,
        `- Status: ${sourceStatusLabel(source)}`,
        `- Discovered: ${source.discoveredAt} via ${source.discoveryProvider}`,
        `- In the prompt: ${source.contextIncluded ? 'yes' : 'no'} · sent to the provider: ${source.providerDisclosed ? 'yes' : 'no'}`,
      ]
      if (source.excerpt !== '') lines.push('', `> ${source.excerpt}`)
      return lines.join('\n')
    })
    .join('\n\n')
  return neutralizeUntrustedMarkers(`${header}\n\n${body}${body === '' ? '' : '\n'}`)
}

/** Validates an imported receipt file and returns its receipt. */
export const parseReceiptExport = (text: string): ResearchReceiptParse => {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not-json' }
  }
  if (typeof value !== 'object' || value === null) {
    return { ok: false, reason: 'not-an-object' }
  }
  const header = value as { format?: unknown; formatVersion?: unknown }
  if (header.format !== RESEARCH_RECEIPT_EXPORT_FORMAT) {
    return { ok: false, reason: 'unknown-format' }
  }
  if (header.formatVersion !== RESEARCH_RECEIPT_EXPORT_VERSION) {
    return { ok: false, reason: 'unsupported-version' }
  }
  const parsed = ResearchReceiptEnvelopeSchema.safeParse(value)
  if (!parsed.success) return { ok: false, reason: 'invalid-shape' }
  return { ok: true, receipt: parsed.data.receipt }
}
