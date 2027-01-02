'use client'

/**
 * Research receipt review panel (#1459, Plan 300).
 *
 * Shows what the last web-research turn attempted and lets the user act on it
 * explicitly: export it, redact it before sharing, delete it, and — only after
 * a deliberate preview — turn retained evidence into pending synthesis
 * proposals (ADR 054). Nothing here writes to the library; accepting a proposal
 * stays with the existing reviewed path, which creates an unverified claim or an
 * undoable entity.
 *
 * Safety: page text is rendered as text (never HTML), a URL only becomes a link
 * when it is `http(s)`, and a failed or refused source is never labelled as
 * evidence the provider saw. Export builders are pure, so reviewing a receipt
 * offline cannot refetch a source.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileText, ShieldOff, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useStudioStore } from '@/lib/studio/store'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import {
  countSourcesByStatus,
  redactResearchReceipt,
  type ResearchReceipt,
} from '@/lib/ai/research-receipt'
import { receiptToJson, receiptToMarkdown } from '@/lib/ai/research-receipt-export'
import {
  deleteResearchReceipt,
  listResearchReceipts,
  saveResearchReceipt,
} from '@/lib/studio/research-receipt-repository'
import { AiSessionLockedError } from '@/lib/studio/ai-session-at-rest'
import type { SynthesisProposal } from '@/lib/synthesis/types'
import { downloadFile } from './download'
import { CreatedProposalRow, SourceRow } from './research-receipt-sources'
import {
  buildClaimProposals,
  buildDraftNoteProposal,
  eligibleClaimSources,
} from './research-receipt-converters'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for research-receipt panel logs. */
const log = logger.child({ area: 'ai' })

/** Most notes offered as a claim target, newest first is close enough here. */
const MAX_TARGET_NOTES = 50

/** The previewed result of a conversion; nothing exists until the user acts. */
interface ConversionPreview {
  note: ReturnType<typeof buildDraftNoteProposal>
  claims: ReturnType<typeof buildClaimProposals>
}

/** Receipt review for the active AI session; null receipt means nothing ran yet. */
export const ResearchReceiptPanel = ({
  receipt,
  sessionId,
}: {
  /** Receipt of the most recent research turn in this tab, when one ran. */
  receipt: ResearchReceipt | null
  /** Durable session to load persisted receipts for. */
  sessionId: string | null
}) => {
  const entities = useStudioStore((state) => state.entities)
  const proposals = useStudioStore((state) => state.proposals)
  const addProposals = useStudioStore((state) => state.addProposals)
  const acceptProposal = useStudioStore((state) => state.acceptProposal)
  const rejectProposal = useStudioStore((state) => state.rejectProposal)

  const [saved, setSaved] = useState<ResearchReceipt[]>([])
  const [override, setOverride] = useState<ResearchReceipt | null>(null)
  const [dismissed, setDismissed] = useState<string[]>([])
  const [reloadKey, setReloadKey] = useState(0)
  const [locked, setLocked] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [targetNoteId, setTargetNoteId] = useState('')
  const [preview, setPreview] = useState<ConversionPreview | null>(null)
  const [created, setCreated] = useState<SynthesisProposal[]>([])

  // Load persisted receipts so a saved receipt survives a reload.
  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const list = await listResearchReceipts({ sessionId: sessionId ?? null })
        if (cancelled) return
        setSaved(list)
        setLocked(false)
      } catch (error) {
        if (cancelled) return
        if (error instanceof AiSessionLockedError) {
          setLocked(true)
          return
        }
        log.error('Failed to read research receipts', { error })
        toast.error(aiT('ai.research.loadError'))
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [sessionId, reloadKey])

  const candidates = [override, receipt, ...saved].filter(
    (candidate): candidate is ResearchReceipt =>
      candidate !== null && !dismissed.includes(candidate.id),
  )
  const active = candidates[0] ?? null
  const eligible = useMemo(() => (active === null ? [] : eligibleClaimSources(active)), [active])
  const eligibleSignature = eligible.map((source) => source.id).join(',')

  // Reset the selection (and any stale preview) whenever the receipt changes,
  // so a preview can never describe a source from a different turn.
  useEffect(() => {
    setSelectedIds(eligibleSignature === '' ? [] : eligibleSignature.split(','))
    setPreview(null)
  }, [eligibleSignature])

  const notes = useMemo(
    () => (entities ?? []).filter((entity) => entity.type === 'note').slice(0, MAX_TARGET_NOTES),
    [entities],
  )
  const targetNote = notes.find((note) => note.id === targetNoteId) ?? notes[0] ?? null

  const refresh = useCallback(() => { setReloadKey((key) => key + 1) }, [])

  const handleExport = useCallback(
    (format: 'json' | 'markdown') => {
      if (active === null) return
      const isJson = format === 'json'
      downloadFile(
        `${active.id}.${isJson ? 'json' : 'md'}`,
        isJson ? receiptToJson(active) : receiptToMarkdown(active),
        isJson ? 'application/json' : 'text/markdown',
      )
      toast.success(aiT('ai.research.exported'))
    },
    [active],
  )

  const handleRedact = useCallback(() => {
    if (active === null) return
    const redacted = redactResearchReceipt(active)
    void (async () => {
      try {
        await saveResearchReceipt(redacted)
        setOverride(redacted)
        refresh()
        toast.success(aiT('ai.research.redactedToast'))
      } catch (error) {
        log.error('Failed to redact a research receipt', { error })
        toast.error(aiT('ai.research.redactError'))
      }
    })()
  }, [active, refresh])

  const handleDelete = useCallback(() => {
    if (active === null) return
    void (async () => {
      try {
        await deleteResearchReceipt(active.id)
        setDismissed((ids) => [...ids, active.id])
        refresh()
        toast.success(aiT('ai.research.deletedToast'))
      } catch (error) {
        log.error('Failed to delete a research receipt', { error })
        toast.error(aiT('ai.research.deleteError'))
      }
    })()
  }, [active, refresh])

  const handlePreview = useCallback(() => {
    if (active === null) return
    setPreview({
      note: buildDraftNoteProposal(active),
      // A claim must attach to a real entity: with no note in the workspace
      // there is nothing to attach to, so the claim list stays empty rather
      // than pointing a claim at the receipt id.
      claims:
        targetNote === null
          ? []
          : buildClaimProposals(active, {
              note: { id: targetNote.id, name: targetNote.name },
              model: active.provider,
              sourceIds: selectedIds,
            }),
    })
  }, [active, selectedIds, targetNote])

  const handleCreateNote = useCallback(() => {
    if (preview === null) return
    addProposals([preview.note])
    setCreated((list) => [preview.note, ...list])
    setPreview(null)
    toast.success(aiT('ai.research.conversion.createdNoteToast'))
  }, [addProposals, preview])

  const handleCreateClaims = useCallback(() => {
    if (preview === null) return
    addProposals(preview.claims)
    setCreated((list) => [...preview.claims, ...list])
    setPreview(null)
    toast.success(aiT('ai.research.conversion.createdClaimsToast', String(preview.claims.length)))
  }, [addProposals, preview])

  const toggleSource = useCallback((id: string) => {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((candidate) => candidate !== id) : [...ids, id]))
  }, [])

  if (active === null) {
    return locked ? (
      <p role="status" className="mt-4 text-label-lg text-ink-mute">
        {aiT('ai.research.locked')}
      </p>
    ) : null
  }

  const counts = countSourcesByStatus(active)
  const liveProposal = (proposal: SynthesisProposal): SynthesisProposal =>
    (proposals ?? []).find((candidate) => candidate.id === proposal.id) ?? proposal
  const summary = aiT(
    'ai.research.summary',
    String(counts.fetched),
    String(counts.failed),
    String(counts.refused),
    String(counts.contextIncluded),
  )

  return (
    <section
      aria-label={aiT('ai.research.title')}
      className="mt-6 rounded-lg border border-border bg-surface-sunken/40 p-4"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-saffron" aria-hidden="true" />
          <h3 className="font-serif text-body-lg font-semibold text-ink">
            {aiT('ai.research.title')}
          </h3>
          {active.redacted && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-caption font-semibold uppercase tracking-wide text-ink-mute">
              {aiT('ai.research.redacted')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => { handleExport('json') }}
            className="min-h-touch rounded-md border border-border px-2.5 py-1 text-label font-medium text-ink-soft transition-colors hover:bg-muted focus-ring"
            aria-label={aiT('ai.research.exportJson')}
          >
            JSON
          </button>
          <button
            type="button"
            onClick={() => { handleExport('markdown') }}
            className="min-h-touch rounded-md border border-border px-2.5 py-1 text-label font-medium text-ink-soft transition-colors hover:bg-muted focus-ring"
            aria-label={aiT('ai.research.exportMarkdown')}
          >
            Markdown
          </button>
          <button
            type="button"
            onClick={handleRedact}
            disabled={active.redacted}
            aria-label={aiT('ai.research.redact')}
            className="flex min-h-touch items-center gap-1 rounded-md border border-border px-2.5 py-1 text-label font-medium text-ink-soft transition-colors hover:bg-muted disabled:opacity-40 focus-ring"
          >
            <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
            {aiT('ai.research.redact')}
          </button>
          <button
            type="button"
            onClick={handleDelete}
            aria-label={aiT('ai.research.delete')}
            className="flex min-h-touch items-center gap-1 rounded-md border border-border px-2.5 py-1 text-label font-medium text-destructive transition-colors hover:bg-muted focus-ring"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {aiT('ai.research.delete')}
          </button>
        </div>
      </div>

      <p className="text-label-lg leading-relaxed text-ink-mute">{aiT('ai.research.description')}</p>
      <p className="mt-1 font-mono text-caption text-ink-faint">{summary}</p>

      <ul className="mt-3 space-y-2">
        {active.sources.map((source) => (
          <SourceRow key={source.id} source={source} />
        ))}
      </ul>

      <div className="mt-4 rounded-md border border-border bg-background p-3">
        <h4 className="font-serif text-body font-semibold text-ink">
          {aiT('ai.research.conversion.title')}
        </h4>
        <p className="mt-1 text-label leading-relaxed text-ink-mute">
          {aiT('ai.research.conversion.description')}
        </p>

        {eligible.length === 0 ? (
          <p className="mt-2 text-label leading-relaxed text-ink-faint">
            {aiT('ai.research.conversion.nothingRetained')}
          </p>
        ) : (
          <>
            <fieldset className="mt-2">
              <legend className="text-label font-medium text-ink-soft">
                {aiT('ai.research.conversion.sources')}
              </legend>
              {eligible.map((source) => (
                <label key={source.id} className="mt-1 flex items-center gap-2 text-label text-ink-mute">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(source.id)}
                    onChange={() => { toggleSource(source.id) }}
                    className="h-4 w-4 accent-saffron"
                  />
                  <span className="break-all font-mono">{source.url}</span>
                </label>
              ))}
            </fieldset>

            <label className="mt-2 flex flex-wrap items-center gap-2 text-label text-ink-soft">
              {aiT('ai.research.conversion.targetNote')}
              <select
                value={targetNote?.id ?? ''}
                onChange={(event) => { setTargetNoteId(event.target.value) }}
                className="min-h-touch rounded-md border border-border bg-background px-1.5 py-1 text-label-lg text-ink focus-ring"
                aria-label={aiT('ai.research.conversion.targetNote')}
              >
                {notes.length === 0 ? (
                  <option value="">{aiT('ai.research.conversion.noNotes')}</option>
                ) : (
                  notes.map((note) => (
                    <option key={note.id} value={note.id}>
                      {note.name}
                    </option>
                  ))
                )}
              </select>
            </label>

            {preview === null ? (
              <button
                type="button"
                onClick={handlePreview}
                className="mt-3 min-h-touch rounded-md border border-saffron/50 px-3 py-1 text-label-lg font-medium text-saffron-deep transition-colors hover:bg-saffron-soft focus-ring"
              >
                {aiT('ai.research.conversion.preview')}
              </button>
            ) : (
              <div className="mt-3 rounded-md border border-dashed border-saffron/50 p-2">
                <p className="text-caption font-semibold uppercase tracking-wide text-saffron-deep">
                  {aiT('ai.research.conversion.previewHeading')}
                </p>
                <p className="mt-1 text-label text-ink">
                  <span className="font-medium">{aiT('ai.research.conversion.draftNote')}:</span>{' '}
                  {preview.note.name}
                </p>
                <p className="mt-1 text-label text-ink-mute">
                  {aiT('ai.research.conversion.createClaims', String(preview.claims.length))}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCreateNote}
                    className="min-h-touch rounded-md bg-saffron px-3 py-1 text-label-lg font-medium text-saffron-foreground transition-colors hover:opacity-90 focus-ring"
                  >
                    {aiT('ai.research.conversion.saveDraft')}
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateClaims}
                    disabled={preview.claims.length === 0}
                    className="min-h-touch rounded-md border border-saffron/50 px-3 py-1 text-label-lg font-medium text-saffron-deep transition-colors hover:bg-saffron-soft disabled:opacity-40 focus-ring"
                  >
                    {aiT('ai.research.conversion.createClaims', String(preview.claims.length))}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {created.length > 0 && (
        <div className="mt-3">
          <h4 className="font-serif text-body font-semibold text-ink">
            {aiT('ai.research.proposals.title')}
          </h4>
          <ul className="mt-2 space-y-2">
            {created.map((proposal) => (
              <CreatedProposalRow
                key={proposal.id}
                proposal={liveProposal(proposal)}
                onAccept={acceptProposal}
                onReject={rejectProposal}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
