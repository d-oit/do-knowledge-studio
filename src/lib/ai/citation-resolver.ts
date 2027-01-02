/**
 * Independent citation check for rendered AI answers (#1447).
 *
 * The provider is *told* to cite `dks:` tokens, which makes its output a
 * suggestion, not evidence. This module resolves every token in an answer
 * against the turn's {@link RetrievalTrace} — by immutable identity, never by a
 * display name — and classifies the ones that do not resolve. A citation that
 * cannot be resolved is reported so the UI can flag it, never silently trusted.
 *
 * Deliberately not a factual-verification pass: a resolved token proves the
 * excerpt was retrieved and shown to the model, not that the generated
 * conclusion is true.
 */

import {
  CITATION_TOKEN_PREFIX,
  type RetrievalTrace,
  type RetrievedSource,
} from './retrieval-trace'

/** Token body: exactly eight lowercase hex characters. */
const TOKEN_BODY_PATTERN = /^[0-9a-f]{8}$/
/** A token-shaped run in an answer: the prefix plus the characters after it. */
const TOKEN_OCCURRENCE_PATTERN = /dks:[0-9a-z]*/gi
/** Opening bracket a model may wrap around a token. */
const OPEN_BRACKET = '['
/** Closing bracket a model may wrap around a token. */
const CLOSE_BRACKET = ']'

/**
 * Why a token did not resolve.
 *
 * - `malformed` — not a token this app can ever emit.
 * - `not-retrieved` — well-formed but absent from the turn's selection
 *   (invented, or carried over from another answer).
 * - `omitted-from-prompt` — retrieved this turn, but the prompt budget kept it
 *   away from the model, so the model could not have read it.
 * - `source-deleted` — retrieved, then the record disappeared before rendering.
 * - `duplicate-token` — two records in the selection share the token.
 */
export type CitationFailureReason =
  | 'malformed'
  | 'not-retrieved'
  | 'omitted-from-prompt'
  | 'source-deleted'
  | 'duplicate-token'

/** Resolution status of one citation token. */
export type CitationStatus = 'resolved' | 'unsent' | 'stale' | 'ambiguous' | 'unknown'

/** One token occurrence in the answer text. */
export interface CitationOccurrence {
  /** Token exactly as it appeared (case preserved). */
  token: string
  /** Start offset of the occurrence in the answer text. */
  start: number
  /** End offset (exclusive) of the occurrence in the answer text. */
  end: number
  status: CitationStatus
  reason?: CitationFailureReason
  /** The retrieved source behind a resolvable token. */
  source?: RetrievedSource
}

/** One distinct token cited by the answer, in first-appearance order. */
export interface CitedToken {
  token: string
  status: CitationStatus
  reason?: CitationFailureReason
  source?: RetrievedSource
  /** How many times the answer cited this token. */
  occurrences: number
}

/** What the answer cited, what it left out, and what could not be resolved. */
export interface AnswerCitationReport {
  /** Distinct cited tokens, in first-appearance order. */
  citations: CitedToken[]
  /** Every occurrence, ordered by position; used to segment the answer. */
  occurrences: CitationOccurrence[]
  /** Sources that were in the prompt but never cited. */
  uncited: RetrievedSource[]
  counts: {
    /** Sources the prompt carried. */
    inPrompt: number
    /** Distinct tokens that resolved to a retrieved, sent source. */
    cited: number
    /** Distinct tokens that did not resolve, for any reason. */
    unresolved: number
  }
}

/** Options for {@link resolveAnswerCitations}. */
export interface ResolveCitationOptions {
  /**
   * Entity ids that still exist. Supplying it turns "record gone since the
   * retrieval snapshot" into a `stale` status instead of a silent success.
   */
  availableEntityIds?: ReadonlySet<string>
}

/** Empty report, used when a turn carries no retrieval trace. */
const EMPTY_REPORT: AnswerCitationReport = {
  citations: [],
  occurrences: [],
  uncited: [],
  counts: { inPrompt: 0, cited: 0, unresolved: 0 },
}

/** Index of token → the sources claiming it. */
const tokenIndexFor = (trace: RetrievalTrace): Map<string, RetrievedSource[]> => {
  const index = new Map<string, RetrievedSource[]>()
  for (const source of trace.sources) {
    const key = source.token.toLowerCase()
    const existing = index.get(key) ?? []
    existing.push(source)
    index.set(key, existing)
  }
  return index
}

/** Classifies one occurrence against the trace and the live corpus. */
const classify = (
  rawToken: string,
  tokenIndex: Map<string, RetrievedSource[]>,
  options: ResolveCitationOptions,
): Pick<CitationOccurrence, 'status' | 'reason' | 'source'> => {
  const key = rawToken.toLowerCase()
  const body = key.slice(CITATION_TOKEN_PREFIX.length)
  const candidates = tokenIndex.get(key)

  if (!TOKEN_BODY_PATTERN.test(body)) return { status: 'unknown', reason: 'malformed' }
  if (candidates === undefined) return { status: 'unknown', reason: 'not-retrieved' }
  if (candidates.length > 1) return { status: 'ambiguous', reason: 'duplicate-token' }

  const source = candidates[0] as RetrievedSource
  if (source.tokenCollision === true) return { status: 'ambiguous', reason: 'duplicate-token' }
  if (!source.includedInPrompt) return { status: 'unsent', reason: 'omitted-from-prompt', source }
  if (options.availableEntityIds !== undefined && !options.availableEntityIds.has(source.entityId)) {
    return { status: 'stale', reason: 'source-deleted', source }
  }
  return { status: 'resolved', source }
}

/**
 * Resolves every citation token in a generated answer.
 *
 * Duplicate citations of the same token are one {@link CitedToken} with an
 * occurrence count; distinct tokens keep first-appearance order so the evidence
 * drawer and the inline markers agree.
 */
export const resolveAnswerCitations = (
  answer: string,
  trace: RetrievalTrace | undefined,
  options: ResolveCitationOptions = {},
): AnswerCitationReport => {
  if (trace === undefined) return EMPTY_REPORT

  const tokenIndex = tokenIndexFor(trace)
  const occurrences: CitationOccurrence[] = []
  for (const match of answer.matchAll(TOKEN_OCCURRENCE_PATTERN)) {
    const rawToken = match[0]
    const start = match.index ?? 0
    occurrences.push({ token: rawToken, start, end: start + rawToken.length, ...classify(rawToken, tokenIndex, options) })
  }

  const byToken = new Map<string, CitedToken>()
  for (const occurrence of occurrences) {
    const key = occurrence.token.toLowerCase()
    const existing = byToken.get(key)
    if (existing === undefined) {
      byToken.set(key, {
        token: occurrence.token,
        status: occurrence.status,
        ...(occurrence.reason !== undefined ? { reason: occurrence.reason } : {}),
        ...(occurrence.source !== undefined ? { source: occurrence.source } : {}),
        occurrences: 1,
      })
      continue
    }
    existing.occurrences += 1
  }

  const citations = [...byToken.values()]
  const citedTokens = new Set(
    citations.filter((citation) => citation.status === 'resolved').map((citation) => citation.token.toLowerCase()),
  )
  const uncited = trace.sources.filter(
    (source) => source.includedInPrompt && !citedTokens.has(source.token.toLowerCase()),
  )

  return {
    citations,
    occurrences,
    uncited,
    counts: {
      inPrompt: trace.includedCount,
      cited: citedTokens.size,
      unresolved: citations.filter((citation) => citation.status !== 'resolved').length,
    },
  }
}

/** One rendered piece of an answer: plain text, or a citation marker. */
export type AnswerSegment =
  | { kind: 'text'; text: string }
  | { kind: 'citation'; occurrence: CitationOccurrence }

/**
 * Splits an answer into text and citation segments.
 *
 * A token wrapped in square brackets absorbs them, so `[dks:1a2b3c4d]` renders
 * as one marker instead of a marker with stray punctuation. Rendering is the
 * caller's job and must stay text: the answer is untrusted content, never HTML.
 */
export const segmentAnswerCitations = (answer: string, report: AnswerCitationReport): AnswerSegment[] => {
  const segments: AnswerSegment[] = []
  let cursor = 0

  for (const occurrence of report.occurrences) {
    const start = absorbStart(answer, occurrence.start)
    const end = absorbEnd(answer, occurrence.end)
    if (start > cursor) segments.push({ kind: 'text', text: answer.slice(cursor, start) })
    segments.push({ kind: 'citation', occurrence: { ...occurrence, start, end } })
    cursor = end
  }

  if (cursor < answer.length) segments.push({ kind: 'text', text: answer.slice(cursor) })
  return segments
}

/** Reads a character without throwing past the ends of the answer. */
const charAt = (text: string, index: number): string | undefined =>
  index < 0 || index >= text.length ? undefined : text[index]

/** Absorbs a directly preceding `[` into the citation marker. */
const absorbStart = (answer: string, start: number): number =>
  charAt(answer, start - 1) === OPEN_BRACKET ? start - 1 : start

/** Absorbs a directly following `]` into the citation marker. */
const absorbEnd = (answer: string, end: number): number =>
  charAt(answer, end) === CLOSE_BRACKET ? end + 1 : end

/**
 * Web sources the answer actually links.
 *
 * The URL is compared as exact text against the answer, so the trace keeps the
 * fetched prose and the citation target separate: a URL match never implies the
 * surrounding sentence was verified.
 */
export const citedResearchUrls = (answer: string, trace: RetrievalTrace | undefined): string[] =>
  (trace?.research ?? []).map((entry) => entry.url).filter((url) => answer.includes(url))
