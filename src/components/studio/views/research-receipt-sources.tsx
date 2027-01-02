/**
 * Presentational rows for the research receipt panel (#1459, Plan 300).
 *
 * Split from `research-receipt-panel.tsx` to keep each file inside the
 * repository's 500-LOC budget. Both rows render recorded facts only: page text
 * is text (never HTML), a URL only becomes a link when it is `http(s)`, and a
 * failed or refused source is never labelled as evidence the provider saw.
 */

import { ExternalLink } from 'lucide-react'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import { isSafeExternalUrl, type ResearchSourceReceipt } from '@/lib/ai/research-receipt'
import type { SynthesisProposal } from '@/lib/synthesis/types'

/** Status copy per recorded fetch outcome. */
const STATUS_LABEL = {
  discovered: 'ai.research.status.discovered',
  fetched: 'ai.research.status.fetched',
  failed: 'ai.research.status.failed',
  refused: 'ai.research.status.refused',
} as const

/** Status colours stay token-based (no hardcoded hex, AGENTS.md). */
const STATUS_CLASS = {
  discovered: 'bg-muted text-ink-mute',
  fetched: 'bg-saffron-soft text-saffron-deep',
  failed: 'bg-destructive/10 text-destructive',
  refused: 'bg-destructive/10 text-destructive',
} as const

/** One attempted source with its exact recorded status. */
export const SourceRow = ({ source }: { source: ResearchSourceReceipt }) => {
  const linkable = isSafeExternalUrl(source.url)
  return (
    <li className="rounded-md border border-border bg-background p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-caption font-semibold uppercase tracking-wide ${STATUS_CLASS[source.status]}`}
        >
          {aiT(STATUS_LABEL[source.status])}
        </span>
        {linkable ? (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${aiT('ai.research.openSource')}: ${source.title === '' ? source.url : source.title}`}
            className="flex min-h-touch items-center gap-1 break-all font-mono text-label text-ink underline decoration-dotted hover:text-saffron-deep focus-ring"
          >
            {source.title === '' ? source.url : source.title}
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        ) : (
          <span className="break-all font-mono text-label text-ink-mute">
            {source.title === '' ? source.url : source.title}
          </span>
        )}
      </div>

      <p className="mt-1 break-all font-mono text-caption text-ink-faint">{source.url}</p>

      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-caption">
        <span className="text-ink-mute">
          {source.contextIncluded ? aiT('ai.research.inPrompt') : aiT('ai.research.notInPrompt')}
        </span>
        {source.providerDisclosed && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-ink-soft">
            {aiT('ai.research.sentToProvider')}
          </span>
        )}
        {source.contextIncluded && !source.providerDisclosed && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-ink-soft">
            {aiT('ai.research.keptLocal')}
          </span>
        )}
      </div>

      {source.reason !== '' && (
        <p className="mt-1.5 text-label text-destructive">{source.reason}</p>
      )}
      {source.excerpt !== '' && (
        <p className="mt-1.5 border-l-2 border-saffron/40 pl-2 text-label italic leading-relaxed text-ink-mute">
          {source.excerpt}
        </p>
      )}
    </li>
  )
}

/** One created proposal with its review actions. */
export const CreatedProposalRow = ({
  proposal,
  onAccept,
  onReject,
}: {
  proposal: SynthesisProposal
  onAccept: (id: string) => void
  onReject: (id: string) => void
}) => {
  const name = proposal.kind === 'entity' ? proposal.name : proposal.statement
  return (
    <li className="rounded-md border border-dashed border-border bg-surface-sunken/40 p-2">
      <p className="font-serif text-label-lg text-ink">{name}</p>
      {proposal.status === 'pending' ? (
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={() => { onAccept(proposal.id) }}
            className="min-h-touch rounded-md bg-saffron px-3 py-1 text-label-lg font-medium text-saffron-foreground transition-colors hover:opacity-90 focus-ring"
          >
            {aiT('ai.research.proposals.accept')}
          </button>
          <button
            type="button"
            onClick={() => { onReject(proposal.id) }}
            className="min-h-touch rounded-md border border-border px-3 py-1 text-label-lg font-medium text-ink-soft transition-colors hover:bg-muted focus-ring"
          >
            {aiT('ai.research.proposals.reject')}
          </button>
        </div>
      ) : (
        <p className="mt-1 text-caption text-ink-faint">
          {proposal.status === 'accepted'
            ? aiT('ai.research.proposals.accepted')
            : aiT('ai.research.proposals.rejected')}
        </p>
      )}
    </li>
  )
}
