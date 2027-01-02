'use client'

/**
 * Resolvable citations and the retrieval-evidence drawer for AI answers (#1447).
 *
 * Two surfaces, one contract: the assistant text is split into text and
 * citation markers so a `dks:` token never renders as prose, and the drawer
 * shows the retrieval-selection record behind that text. A marker is a link
 * only when the token resolves to a retrieved source that actually reached the
 * prompt; everything else is rendered as a flagged, non-interactive note.
 *
 * Everything here is derived from the in-memory trace plus the answer string.
 * The answer is untrusted content and is rendered as text, never as HTML.
 */

import type { ReactNode } from 'react'
import { FileText, Link2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import {
  citedResearchUrls,
  resolveAnswerCitations,
  segmentAnswerCitations,
  type AnswerCitationReport,
  type CitationOccurrence,
} from '@/lib/ai/citation-resolver'
import { formatScore, type RetrievalTrace, type RetrievedSource } from '@/lib/ai/retrieval-trace'

/** Total evidence drawer props: answer text plus the turn's retrieval record. */
export interface AiAnswerEvidenceProps {
  content: string
  trace?: RetrievalTrace
  /** Entity ids that still exist; enables the stale-source check. */
  availableEntityIds?: ReadonlySet<string>
  /** Navigate to a resolved source (entity editor / claim owner). */
  onNavigateSource?: (source: RetrievedSource) => void
}

/** Inline markers need only the answer and its trace. */
export type AiAnswerContentProps = Pick<
  AiAnswerEvidenceProps,
  'content' | 'trace' | 'availableEntityIds' | 'onNavigateSource'
>

/** Human-readable reason for a marker that did not resolve. */
const statusMessage = (occurrence: Pick<CitationOccurrence, 'status' | 'reason'>): string => {
  if (occurrence.status === 'unknown') {
    return occurrence.reason === 'malformed'
      ? aiT('ai.chat.evidence.citation.malformed')
      : aiT('ai.chat.evidence.citation.notRetrieved')
  }
  if (occurrence.status === 'unsent') return aiT('ai.chat.evidence.citation.unsent')
  if (occurrence.status === 'stale') return aiT('ai.chat.evidence.citation.stale')
  if (occurrence.status === 'ambiguous') return aiT('ai.chat.evidence.citation.ambiguous')
  return aiT('ai.chat.evidence.citation.unsupported')
}

/** Accepts only absolute http(s) URLs as links; anything else stays text. */
const isSafeHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Marker label: the source's ranking position, never a name match. */
const markerLabel = (source: RetrievedSource): string => String(source.rank)

/** One inline marker: navigation when it resolves, a flagged note when it does not. */
const CitationMarker = ({
  occurrence,
  onNavigateSource,
}: {
  occurrence: CitationOccurrence
  onNavigateSource?: (source: RetrievedSource) => void
}) => {
  const { source, status } = occurrence
  if (status === 'resolved' && source !== undefined) {
    return (
      <button
        type="button"
        onClick={() => { onNavigateSource?.(source) }}
        className="mx-0.5 inline-flex min-h-touch min-w-touch items-center justify-center rounded-full border border-saffron/50 bg-saffron-soft px-1.5 align-baseline text-caption font-semibold text-saffron-deep transition-colors hover:border-saffron focus-ring"
        aria-label={aiT('ai.chat.evidence.citation.navigate', source.displayName)}
        title={source.displayName}
        data-citation-status="resolved"
      >
        {markerLabel(source)}
      </button>
    )
  }

  return (
    <span
      role="note"
      className="mx-0.5 inline-flex flex-wrap items-center gap-1 rounded border border-destructive/50 bg-destructive/5 px-1.5 align-baseline text-caption text-destructive"
      aria-label={`${aiT('ai.chat.evidence.citation.unsupported')}: ${occurrence.token}`}
      data-citation-status={status}
    >
      <span className="font-mono">{occurrence.token}</span>
      <span>{statusMessage(occurrence)}</span>
    </span>
  )
}

/** Assistant answer text with citation markers in place of raw tokens. */
export const AiAnswerContent = ({ content, trace, availableEntityIds, onNavigateSource }: AiAnswerContentProps) => {
  const report = resolveAnswerCitations(content, trace, {
    ...(availableEntityIds !== undefined ? { availableEntityIds } : {}),
  })
  const segments = segmentAnswerCitations(content, report)

  return (
    <>
      {segments.map((segment, index) => segment.kind === 'text' ? (
        <span key={`text-${String(index)}`}>{segment.text}</span>
      ) : (
        <CitationMarker
          key={`citation-${String(index)}`}
          occurrence={segment.occurrence}
          {...(onNavigateSource !== undefined ? { onNavigateSource } : {})}
        />
      ))}
    </>
  )
}

/** Chip-style label shared by the drawer's source rows. */
const EvidenceBadge = ({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' }) => (
  <span
    className={cn(
      'inline-flex items-center rounded-full border px-1.5 py-0.5 text-label',
      tone === 'good' && 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700',
      tone === 'warn' && 'border-destructive/50 bg-destructive/5 text-destructive',
      tone === 'neutral' && 'border-border text-ink-soft',
    )}
  >
    {children}
  </span>
)

/** One retrieved source with its provenance, rank, score and excerpt. */
const EvidenceSourceRow = ({
  source,
  cited,
  onNavigateSource,
}: {
  source: RetrievedSource
  cited: boolean
  onNavigateSource?: (source: RetrievedSource) => void
}) => (
  <li className="space-y-1 rounded border border-border/60 bg-background/60 p-2">
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => { onNavigateSource?.(source) }}
        className="inline-flex min-h-touch items-center gap-1 rounded text-body-sm font-medium text-ink underline-offset-2 hover:underline focus-ring"
        aria-label={aiT('ai.chat.evidence.source.navigate', source.displayName)}
      >
        <span className="font-mono text-caption text-ink-faint">[{source.token}]</span>
        {source.displayName}
      </button>
      <EvidenceBadge>
        {source.kind === 'claim'
          ? aiT('ai.chat.evidence.source.kindClaim')
          : aiT('ai.chat.evidence.source.kindEntity')}
      </EvidenceBadge>
      <EvidenceBadge>
        {source.includedInPrompt
          ? aiT('ai.chat.evidence.source.inPrompt')
          : aiT('ai.chat.evidence.source.omitted')}
      </EvidenceBadge>
      {/* An omitted source was never shown to the model, so calling it
          "not cited" would imply a failure the model never had a chance to
          make. Only prompt-included sources get a cited/uncited verdict. */}
      {source.includedInPrompt && (
        <EvidenceBadge tone={cited ? 'good' : 'neutral'}>
          {cited ? aiT('ai.chat.evidence.source.cited') : aiT('ai.chat.evidence.source.uncited')}
        </EvidenceBadge>
      )}
      <span className="text-label text-ink-faint">
        {aiT('ai.chat.evidence.source.rank', String(source.rank))} ·{' '}
        {aiT('ai.chat.evidence.source.score', formatScore(source.score))}
      </span>
    </div>
    {source.sourceUri !== undefined && (
      isSafeHttpUrl(source.sourceUri) ? (
        <a
          href={source.sourceUri}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex min-h-touch items-center gap-1 text-caption text-ink-soft underline underline-offset-2 focus-ring"
          aria-label={`${aiT('ai.chat.evidence.source.uri')}: ${source.sourceUri}`}
        >
          <Link2 className="h-3 w-3" aria-hidden="true" />
          {source.sourceUri}
        </a>
      ) : (
        <span className="text-caption text-ink-faint">{source.sourceUri}</span>
      )
    )}
    <p className="text-caption text-ink-soft">
      <span className="text-ink-faint">
        {source.truncated
          ? aiT('ai.chat.evidence.excerptTruncated')
          : aiT('ai.chat.evidence.excerpt')}
        :{' '}
      </span>
      {source.excerpt}
    </p>
  </li>
)

/** Unresolved citations, listed with the reason they did not resolve. */
const UnresolvedList = ({ report }: { report: AnswerCitationReport }) => {
  const unresolved = report.citations.filter((citation) => citation.status !== 'resolved')
  if (unresolved.length === 0) return null
  return (
    <section className="space-y-1">
      <h4 className="text-label font-semibold uppercase tracking-wide text-destructive">
        {aiT('ai.chat.evidence.unresolvedHeading')}
      </h4>
      <ul className="space-y-1">
        {unresolved.map((citation) => (
          <li key={citation.token} className="flex flex-wrap items-center gap-1.5 text-caption text-ink-soft">
            <span className="font-mono">{citation.token}</span>
            <EvidenceBadge tone="warn">{statusMessage(citation)}</EvidenceBadge>
          </li>
        ))}
      </ul>
      <p className="text-caption text-ink-faint">{aiT('ai.chat.evidence.unresolvedHint')}</p>
    </section>
  )
}

/** Web sources consulted for the turn, URL kept separate from fetched prose. */
const ResearchList = ({ content, trace }: { content: string; trace: RetrievalTrace }) => {
  if (trace.research.length === 0) return null
  const linked = new Set(citedResearchUrls(content, trace))
  return (
    <section className="space-y-1">
      <h4 className="text-label font-semibold uppercase tracking-wide text-ink-faint">
        {aiT('ai.chat.evidence.researchHeading')}
      </h4>
      <ul className="space-y-1">
        {trace.research.map((entry) => (
          <li key={entry.url} className="flex flex-wrap items-center gap-1.5 text-caption">
            {isSafeHttpUrl(entry.url) ? (
              <a
                href={entry.url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-ink-soft underline underline-offset-2 focus-ring"
              >
                {entry.title !== '' ? entry.title : entry.url}
              </a>
            ) : (
              <span className="text-ink-soft">{entry.title !== '' ? entry.title : entry.url}</span>
            )}
            {linked.has(entry.url) && <EvidenceBadge tone="good">{aiT('ai.chat.evidence.source.cited')}</EvidenceBadge>}
            {entry.status === 'failed' && (
              <EvidenceBadge tone="warn">
                {aiT('ai.chat.evidence.researchFailed', entry.error ?? '')}
              </EvidenceBadge>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Summary line: the shortest honest statement of what local retrieval did. */
const summaryText = (trace: RetrievalTrace, report: AnswerCitationReport): string => {
  if (trace.augmentation === 'off') return aiT('ai.chat.evidence.off')
  if (trace.includedCount === 0) return aiT('ai.chat.evidence.none')
  return aiT('ai.chat.evidence.counts', String(trace.includedCount), String(report.counts.cited))
}

/** Served-ranking explanation; a lexical fallback is never called semantic. */
const modeText = (trace: RetrievalTrace): string => {
  if (trace.fallback === 'lexical') return aiT('ai.chat.evidence.fallback')
  return trace.servedSignal === 'hybrid'
    ? aiT('ai.chat.evidence.mode.hybrid')
    : aiT('ai.chat.evidence.mode.lexical')
}

/**
 * Collapsible evidence region under an assistant bubble.
 *
 * Renders nothing without a trace: a restored session has no retrieval record,
 * and inventing one would be exactly the kind of unfounded grounding claim this
 * feature exists to prevent.
 */
export const AiAnswerEvidence = ({
  content,
  trace,
  availableEntityIds,
  onNavigateSource,
}: AiAnswerEvidenceProps) => {
  if (trace === undefined) return null
  const report = resolveAnswerCitations(content, trace, {
    ...(availableEntityIds !== undefined ? { availableEntityIds } : {}),
  })
  const unresolvedCount = report.counts.unresolved

  return (
    <details className="mt-1 rounded-md border border-border bg-muted/20 text-caption">
      <summary className="flex min-h-touch cursor-pointer flex-wrap items-center gap-1.5 px-2 py-1.5 text-ink-soft focus-ring">
        <FileText className="h-3 w-3 text-saffron" aria-hidden="true" />
        <span className="font-medium">{aiT('ai.chat.evidence.summary')}</span>
        <span aria-hidden="true">·</span>
        <span>{summaryText(trace, report)}</span>
        {trace.omittedCount > 0 && (
          <span className="text-ink-faint">
            · {aiT('ai.chat.evidence.omitted', String(trace.omittedCount))}
          </span>
        )}
        {unresolvedCount > 0 && (
          <span className="text-destructive">· {aiT('ai.chat.evidence.unresolvedCount', String(unresolvedCount))}</span>
        )}
      </summary>

      <div className="space-y-2 px-2 pb-2">
        <p className="text-caption text-ink-faint">{modeText(trace)}</p>
        {trace.augmentation === 'off' && (
          <p className="text-caption text-ink-soft">{aiT('ai.chat.evidence.offHint')}</p>
        )}
        {trace.augmentation === 'on' && trace.includedCount === 0 && (
          <p className="text-caption text-ink-soft">{aiT('ai.chat.evidence.noneHint')}</p>
        )}
        {trace.sources.length > 0 && (
          <ul className="space-y-1.5">
            {trace.sources.map((source) => (
              <EvidenceSourceRow
                key={source.token}
                source={source}
                cited={report.citations.some(
                  (citation) => citation.status === 'resolved' && citation.source?.token === source.token,
                )}
                {...(onNavigateSource !== undefined ? { onNavigateSource } : {})}
              />
            ))}
          </ul>
        )}
        <UnresolvedList report={report} />
        <ResearchList content={content} trace={trace} />
      </div>
    </details>
  )
}
