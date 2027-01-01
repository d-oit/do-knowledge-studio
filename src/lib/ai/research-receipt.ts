/**
 * Local, reviewable receipts for web research turns (#1459).
 *
 * A research receipt is a small bounded record of what one opt-in research turn
 * attempted: every source URL, when and how it was discovered, whether the
 * fetch succeeded, failed or was refused by the SSRF guard, whether a bounded
 * excerpt was retained with consent, and whether that snippet actually reached
 * the outgoing prompt (and, if so, whether it left the device).
 *
 * Boundaries this module deliberately keeps:
 *
 * - **Raw page text is memory-only.** Only {@link RESEARCH_RECEIPT_MAX_EXCERPT_CHARS}
 *   of an already-bounded snippet is retained, and only when the caller passes
 *   `retainExcerpts` (an explicit, per-settings consent).
 * - **Nothing here is canonical truth.** A receipt is evidence for a human to
 *   review; converting it produces pending synthesis proposals (ADR 054), never
 *   an entity, claim, or verified statement.
 * - **No secrets.** A receipt has no field for an API key, an
 *   `Authorization` header, or a provider response body, so none can be
 *   persisted or exported.
 * - **No network.** Every function is pure; exporting or replaying a receipt
 *   offline cannot refetch a source.
 *
 * Everything read back from storage or an imported file is data: it is
 * validated with Zod, rendered as text (never as HTML), and a URL only becomes
 * a link when {@link isSafeExternalUrl} accepts it.
 */

import { z } from 'zod'
import { selectResearchSources, type ResearchResult } from './research'

/** Version of the persisted receipt shape. */
export const RESEARCH_RECEIPT_SCHEMA_VERSION = 1
/** Most sources one receipt may record. Extra discovered URLs are dropped. */
export const RESEARCH_RECEIPT_MAX_SOURCES = 20
/** Longest source URL kept in a receipt. */
export const RESEARCH_RECEIPT_MAX_URL_CHARS = 2048
/** Longest page-controlled title kept in a receipt. */
export const RESEARCH_RECEIPT_MAX_TITLE_CHARS = 200
/** Longest bounded excerpt retained with consent. */
export const RESEARCH_RECEIPT_MAX_EXCERPT_CHARS = 600
/** Longest failure/refusal reason kept in a receipt. */
export const RESEARCH_RECEIPT_MAX_REASON_CHARS = 240
/** Longest research query kept in a receipt. */
export const RESEARCH_RECEIPT_MAX_QUERY_CHARS = 1000
/** Longest provider or discovery-provider label kept in a receipt. */
export const RESEARCH_RECEIPT_MAX_PROVIDER_CHARS = 64
/** Longest id kept in a receipt (a UUID is 36 characters). */
export const RESEARCH_RECEIPT_MAX_ID_CHARS = 64
/** Longest ISO 8601 timestamp kept in a receipt. */
export const RESEARCH_RECEIPT_MAX_TIMESTAMP_CHARS = 40
/** Discovery provider recorded for links the user typed in the prompt. */
export const RESEARCH_DISCOVERY_PROVIDER = 'prompt-link-extraction'

/** Fetch outcome of one source, in the order the user can observe them. */
export type ResearchSourceStatus = 'discovered' | 'fetched' | 'failed' | 'refused'

/** One attempted source of a research turn. */
export interface ResearchSourceReceipt {
  /** Stable id of this source within the receipt. */
  id: string
  /** Source URL, or its origin once redacted. */
  url: string
  /** Page-controlled title; empty when unknown or redacted. */
  title: string
  /** ISO 8601 timestamp when the URL was discovered. */
  discoveredAt: string
  /** How the URL was discovered (a fixed label, never model output). */
  discoveryProvider: string
  /** Exact fetch outcome: discovered, fetched, failed, or refused. */
  status: ResearchSourceStatus
  /** Bounded failure/refusal reason; empty unless the fetch did not succeed. */
  reason: string
  /** Bounded excerpt of the page, retained only with consent. */
  excerpt: string
  /** Whether {@link excerpt} was retained (consent was given). */
  excerptRetained: boolean
  /** True only when this source's snippet entered the outgoing prompt. */
  contextIncluded: boolean
  /** True only when that snippet was sent to a provider off this device. */
  providerDisclosed: boolean
}

/** One research turn, as reviewable local evidence. */
export interface ResearchReceipt {
  /** Unique receipt identifier. */
  id: string
  /** Persisted shape version; an unknown version is rejected on read. */
  schemaVersion: number
  /** Durable AI session this turn belonged to, when there was one. */
  sessionId: string | null
  /** The turn (user message) this receipt belongs to, when there was one. */
  turnId: string | null
  /** Provider the prompt was addressed to (a label, never a credential). */
  provider: string
  /** Bounded research query that produced this turn. */
  query: string
  /** ISO 8601 creation timestamp. */
  createdAt: string
  /** ISO 8601 last-modified timestamp. */
  updatedAt: string
  /** Whether bounded excerpts were retained when this receipt was created. */
  retainExcerpts: boolean
  /** True once the user redacted the receipt before sharing it. */
  redacted: boolean
  /** Sources in discovery order. */
  sources: ResearchSourceReceipt[]
}

/** Why a stored or imported receipt was rejected. */
export type ResearchReceiptRejection =
  | 'not-an-object'
  | 'unsupported-version'
  | 'invalid-shape'
  | 'unknown-format'
  | 'not-json'

/** Outcome of validating untrusted receipt data. */
export type ResearchReceiptParse =
  | { ok: true; receipt: ResearchReceipt }
  | { ok: false; reason: ResearchReceiptRejection }

/** Truncates text to a bound without inventing content. */
const bound = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text)

/** Source status values accepted from storage. */
const SourceStatusSchema = z.enum(['discovered', 'fetched', 'failed', 'refused'])

/** Validates one persisted source record. */
export const ResearchSourceReceiptSchema = z.object({
  id: z.string().min(1).max(RESEARCH_RECEIPT_MAX_ID_CHARS),
  url: z.string().max(RESEARCH_RECEIPT_MAX_URL_CHARS),
  title: z.string().max(RESEARCH_RECEIPT_MAX_TITLE_CHARS),
  discoveredAt: z.string().min(1).max(RESEARCH_RECEIPT_MAX_TIMESTAMP_CHARS),
  discoveryProvider: z.string().min(1).max(RESEARCH_RECEIPT_MAX_PROVIDER_CHARS),
  status: SourceStatusSchema,
  reason: z.string().max(RESEARCH_RECEIPT_MAX_REASON_CHARS),
  excerpt: z.string().max(RESEARCH_RECEIPT_MAX_EXCERPT_CHARS),
  excerptRetained: z.boolean(),
  contextIncluded: z.boolean(),
  providerDisclosed: z.boolean(),
})

/** Validates a persisted receipt record at the storage boundary. */
export const ResearchReceiptSchema = z.object({
  id: z.string().min(1).max(RESEARCH_RECEIPT_MAX_ID_CHARS),
  schemaVersion: z.literal(RESEARCH_RECEIPT_SCHEMA_VERSION),
  sessionId: z.string().min(1).max(RESEARCH_RECEIPT_MAX_ID_CHARS).nullable(),
  turnId: z.string().min(1).max(RESEARCH_RECEIPT_MAX_ID_CHARS).nullable(),
  provider: z.string().min(1).max(RESEARCH_RECEIPT_MAX_PROVIDER_CHARS),
  query: z.string().max(RESEARCH_RECEIPT_MAX_QUERY_CHARS),
  createdAt: z.string().min(1).max(RESEARCH_RECEIPT_MAX_TIMESTAMP_CHARS),
  updatedAt: z.string().min(1).max(RESEARCH_RECEIPT_MAX_TIMESTAMP_CHARS),
  retainExcerpts: z.boolean(),
  redacted: z.boolean(),
  sources: z.array(ResearchSourceReceiptSchema).max(RESEARCH_RECEIPT_MAX_SOURCES),
})

/** Stable comparison key for a URL: drops the fragment so a duplicate collapses. */
export const normalizeReceiptUrl = (url: string): string => {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}${parsed.search}`
  } catch {
    return url
  }
}

/** Whether a URL may be rendered as an external link (never `javascript:`/`data:`). */
export const isSafeExternalUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Options for {@link createDraftReceipt}. */
export interface CreateDraftReceiptOptions {
  query: string
  provider: string
  sessionId: string | null
  turnId: string | null
  urls: string[]
  retainExcerpts: boolean
  /** Override the id (tests, and deterministic imports). */
  id?: string
  /** Override the timestamp (tests). */
  now?: string
}

/**
 * Builds the draft receipt of a research turn: one `discovered` source per
 * unique URL, before any request leaves the browser. Persisting this draft
 * first is what makes a run auditable even if the fetch never completes.
 */
export const createDraftReceipt = (options: CreateDraftReceiptOptions): ResearchReceipt => {
  const now = options.now ?? new Date().toISOString()
  const id = options.id ?? crypto.randomUUID()
  const seen = new Set<string>()
  const sources: ResearchSourceReceipt[] = []
  for (const rawUrl of options.urls) {
    const url = normalizeReceiptUrl(bound(rawUrl, RESEARCH_RECEIPT_MAX_URL_CHARS))
    if (seen.has(url)) continue
    seen.add(url)
    if (sources.length >= RESEARCH_RECEIPT_MAX_SOURCES) break
    sources.push({
      id: crypto.randomUUID(),
      url,
      title: '',
      discoveredAt: now,
      discoveryProvider: RESEARCH_DISCOVERY_PROVIDER,
      status: 'discovered',
      reason: '',
      excerpt: '',
      excerptRetained: false,
      contextIncluded: false,
      providerDisclosed: false,
    })
  }
  return {
    id,
    schemaVersion: RESEARCH_RECEIPT_SCHEMA_VERSION,
    sessionId: options.sessionId,
    turnId: options.turnId,
    provider: bound(options.provider, RESEARCH_RECEIPT_MAX_PROVIDER_CHARS),
    query: bound(options.query, RESEARCH_RECEIPT_MAX_QUERY_CHARS),
    createdAt: now,
    updatedAt: now,
    retainExcerpts: options.retainExcerpts,
    redacted: false,
    sources,
  }
}

/** Maps one fetch result onto the source status it represents. */
const statusFor = (result: ResearchResult): ResearchSourceStatus => {
  if (result.success) return 'fetched'
  // `buildReaderRequestUrl` refuses a blocked scheme/host with a "Blocked ..."
  // message before any request is made; that is a refusal, not a failure.
  return (result.error ?? '').startsWith('Blocked') ? 'refused' : 'failed'
}

/**
 * Applies fetch outcomes to a draft receipt: the exact status, bounded title,
 * and (with consent) a bounded excerpt of every source whose fetch returned.
 * A source with no result stays `discovered` — never a silent success.
 */
export const applyFetchOutcome = (
  receipt: ResearchReceipt,
  results: ResearchResult[],
  now?: string,
): ResearchReceipt => {
  const byUrl = new Map<string, ResearchResult>()
  for (const result of results) byUrl.set(normalizeReceiptUrl(result.url), result)
  const sources = receipt.sources.map((source) => {
    const result = byUrl.get(source.url)
    if (result === undefined) return source
    const status = statusFor(result)
    if (status !== 'fetched') {
      return {
        ...source,
        status,
        title: '',
        reason: bound(result.error ?? '', RESEARCH_RECEIPT_MAX_REASON_CHARS),
        excerpt: '',
        excerptRetained: false,
      }
    }
    const snippet = selectResearchSources([result])[0]?.snippet ?? ''
    const retained = receipt.retainExcerpts && snippet !== ''
    return {
      ...source,
      status,
      title: bound(result.title, RESEARCH_RECEIPT_MAX_TITLE_CHARS),
      reason: '',
      excerpt: retained ? bound(snippet, RESEARCH_RECEIPT_MAX_EXCERPT_CHARS) : '',
      excerptRetained: retained,
    }
  })
  return { ...receipt, sources, updatedAt: now ?? new Date().toISOString() }
}

/**
 * Records which sources actually reached the outgoing prompt. It reads the same
 * selector `buildResearchContext` uses, so "context-included" in the audit UI
 * cannot drift from what the provider was given. A failed or refused source is
 * never included.
 */
export const markContextIncluded = (
  receipt: ResearchReceipt,
  results: ResearchResult[],
  options: { providerDisclosed: boolean; now?: string },
): ResearchReceipt => {
  const included = new Set(
    selectResearchSources(results).map((source) => normalizeReceiptUrl(source.url)),
  )
  const sources = receipt.sources.map((source) => {
    const contextIncluded = included.has(source.url)
    return {
      ...source,
      contextIncluded,
      providerDisclosed: contextIncluded && options.providerDisclosed,
    }
  })
  return { ...receipt, sources, updatedAt: options.now ?? new Date().toISOString() }
}

/** Per-status counts shown by the review panel. */
export interface ResearchSourceCounts {
  discovered: number
  fetched: number
  failed: number
  refused: number
  contextIncluded: number
  providerDisclosed: number
}

/** Counts sources by status, plus the context/disclosure totals. */
export const countSourcesByStatus = (receipt: ResearchReceipt): ResearchSourceCounts => {
  const counts: ResearchSourceCounts = {
    discovered: 0,
    fetched: 0,
    failed: 0,
    refused: 0,
    contextIncluded: 0,
    providerDisclosed: 0,
  }
  for (const source of receipt.sources) {
    counts[source.status] += 1
    if (source.contextIncluded) counts.contextIncluded += 1
    if (source.providerDisclosed) counts.providerDisclosed += 1
  }
  return counts
}

/** Origin-only form of a URL, or an empty string when it cannot be parsed. */
const originOf = (url: string): string => {
  try {
    return `${new URL(url).origin}/`
  } catch {
    return ''
  }
}

/**
 * Removes the shareable-but-sensitive parts of a receipt: the page path and
 * query, the page title, the retained excerpt, and the failure reason. Statuses,
 * timestamps and the provider label stay so the audit trail remains honest.
 * Idempotent, so a saved redacted receipt can be redacted again safely.
 */
export const redactResearchReceipt = (receipt: ResearchReceipt): ResearchReceipt => ({
  ...receipt,
  redacted: true,
  sources: receipt.sources.map((source) => ({
    ...source,
    url: originOf(source.url),
    title: '',
    reason: '',
    excerpt: '',
    excerptRetained: false,
  })),
})

/**
 * Validates untrusted receipt data (an IndexedDB record or an imported file).
 * An unknown schema version is rejected by name rather than defaulted, so a
 * future shape is never read as the current one.
 */
export const parseResearchReceipt = (value: unknown): ResearchReceiptParse => {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, reason: 'not-an-object' }
  }
  const version = (value as { schemaVersion?: unknown }).schemaVersion
  if (version !== RESEARCH_RECEIPT_SCHEMA_VERSION) {
    return { ok: false, reason: 'unsupported-version' }
  }
  const parsed = ResearchReceiptSchema.safeParse(value)
  if (!parsed.success) return { ok: false, reason: 'invalid-shape' }
  return { ok: true, receipt: parsed.data }
}
