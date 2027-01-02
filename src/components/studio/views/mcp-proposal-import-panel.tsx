'use client'

/**
 * Offline MCP proposal import (#1466).
 *
 * One local JSON file, previewed before anything is stored. The first click
 * only reads and previews; the explicit "Add to review inbox" stores pending
 * proposals, and even then no entity, claim or graph link is created — that
 * still needs the existing per-item accept. Cancelling the preview, closing the
 * tab or reloading mid-preview changes nothing (the batch is never persisted).
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { toast } from 'sonner'
import { useStudioStore } from '@/lib/studio/store'
import { MAX_PROPOSAL_BATCH_CHARS } from 'dks-core'
import {
  buildImportPreview,
  proposalsToAdd,
  type ImportFailure,
  type ImportPreview,
} from '@/lib/synthesis/mcp-import'
import type { SynthesisProposal } from '@/lib/synthesis/types'
import {
  translate,
  translateImportFailure,
  translateImportReason,
} from '@/lib/i18n/messages/synthesis'
import { ProposalRow } from './synthesis-inbox-panel'

/** File types the picker offers; the schema does the real checking. */
const ACCEPTED_FILE_TYPES = '.json,application/json'
/** Most bytes one UTF-8 character can occupy, for the pre-read size guard. */
const MAX_UTF8_BYTES_PER_CHAR = 4
/**
 * Byte cap checked BEFORE `file.text()` runs.
 *
 * The character cap lives in the shared schema, but reading a multi-gigabyte
 * file into memory to then reject it would already have cost the tab; the byte
 * cap is the character cap at its worst-case encoding width.
 */
const MAX_BATCH_FILE_BYTES = MAX_PROPOSAL_BATCH_CHARS * MAX_UTF8_BYTES_PER_CHAR

/** Disposition badge styling, kept out of the JSX for readability. */
const DISPOSITION_CLASS: Record<'add' | 'skip' | 'refuse', string> = {
  add: 'bg-saffron-soft text-saffron-deep',
  skip: 'bg-muted text-ink-mute',
  refuse: 'bg-background text-destructive',
}

/** One previewed row: label, disposition and the reasons it carries. */
const PreviewRow = ({ item }: { item: ImportPreview['items'][number] }) => (
  <li className="rounded-md border border-border bg-background p-2">
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={`rounded-full px-2 py-0.5 text-caption font-semibold uppercase tracking-wide ${DISPOSITION_CLASS[item.disposition]}`}
      >
        {translate(`synthesis.import.disposition.${item.disposition}`)}
      </span>
      <span className="rounded-full bg-muted px-2 py-0 text-caption font-medium text-ink-mute">
        {translate(
          item.kind === 'entity'
            ? 'synthesis.kindEntity'
            : item.kind === 'claim'
              ? 'synthesis.kindClaim'
              : 'synthesis.kindLink',
        )}
      </span>
      <p className="flex-1 text-label-lg leading-relaxed text-ink">{item.title}</p>
    </div>
    <p className="mt-1 text-caption text-ink-faint">
      {translate('synthesis.import.fromBundle', item.source.bundleId)}
      {item.source.conceptName === undefined
        ? null
        : ` · ${translate('synthesis.import.fromConcept', item.source.conceptName)}`}
    </p>
    {item.reasons.length > 0 && (
      <ul className="mt-1 space-y-0.5">
        {item.reasons.map((reason) => (
          <li key={reason} className="text-caption leading-relaxed text-ink-mute">
            {translateImportReason(reason)}
          </li>
        ))}
      </ul>
    )}
  </li>
)

/** One imported proposal with its accept/reject actions. */
const ImportedList = ({
  proposals,
  onAccept,
  onReject,
}: {
  proposals: SynthesisProposal[]
  onAccept: (id: string) => void
  onReject: (id: string) => void
}) => (
  <div className="mt-4">
    <h4 className="font-serif text-body font-semibold text-ink">
      {translate('synthesis.import.listTitle')}
    </h4>
    {proposals.length === 0 ? (
      <p className="mt-1 text-label-lg leading-relaxed text-ink-mute">
        {translate('synthesis.import.listEmpty')}
      </p>
    ) : (
      <ul className="mt-2 space-y-2">
        {proposals.map((proposal) => (
          <ProposalRow
            key={proposal.id}
            proposal={proposal}
            onAccept={onAccept}
            onReject={onReject}
          />
        ))}
      </ul>
    )}
  </div>
)

/** Offline import panel: choose a file, preview it, then explicitly add it. */
export const McpProposalImportPanel = () => {
  const entities = useStudioStore((state) => state.entities)
  const claims = useStudioStore((state) => state.claims)
  const proposals = useStudioStore((state) => state.proposals)
  const addProposals = useStudioStore((state) => state.addProposals)
  const acceptProposal = useStudioStore((state) => state.acceptProposal)
  const rejectProposal = useStudioStore((state) => state.rejectProposal)

  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [failure, setFailure] = useState<ImportFailure | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // `?? []`: a host that supplies a partial state (a mocked store, or an
  // envelope hydrated before this panel existed) must not crash the editor.
  const imported = useMemo(
    () => (proposals ?? []).filter((proposal) => proposal.origin !== undefined),
    [proposals],
  )

  const handleFile = useCallback(
    async (file: File): Promise<void> => {
      setFailure(null)
      setPreview(null)
      if (file.size > MAX_BATCH_FILE_BYTES) {
        setFailure({ ok: false, reason: 'too-large', message: 'file exceeds byte cap' })
        return
      }
      setBusy(true)
      try {
        const result = buildImportPreview(await file.text(), {
          entities: entities ?? [],
          claims: claims ?? [],
          proposals: proposals ?? [],
        })
        if (!result.ok) setFailure(result)
        else setPreview(result)
      } catch (error) {
        // Reading a local file can fail (permissions, a moved file); a generic
        // message is shown and the technical detail stays in the console.
        console.error('MCP proposal import: could not read the file', error)
        setFailure({ ok: false, reason: 'not-json', message: 'unreadable' })
      } finally {
        setBusy(false)
        // Reset so choosing the same file again still fires a change event.
        if (inputRef.current !== null) inputRef.current.value = ''
      }
    },
    [entities, claims, proposals],
  )

  const handleAdd = useCallback(() => {
    if (preview === null) return
    const records = proposalsToAdd(preview)
    addProposals(records)
    toast.success(translate('synthesis.import.added', String(records.length)))
    setPreview(null)
  }, [preview, addProposals])

  const handleCancel = useCallback(() => {
    setPreview(null)
    setFailure(null)
  }, [])

  return (
    <section
      aria-label={translate('synthesis.import.title')}
      className="mt-6 rounded-lg border border-border bg-surface-sunken/40 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-serif text-body-lg font-semibold text-ink">
          {translate('synthesis.import.title')}
        </h3>
        <label className="flex min-h-touch cursor-pointer items-center gap-1 rounded-md border border-saffron/50 px-2.5 py-1 text-label font-medium text-saffron-deep transition-colors hover:bg-saffron-soft focus-ring">
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          {busy ? translate('synthesis.import.reading') : translate('synthesis.import.choose')}
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_FILE_TYPES}
            className="sr-only"
            disabled={busy}
            aria-label={translate('synthesis.import.choose')}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file !== undefined) void handleFile(file)
            }}
          />
        </label>
      </div>

      <p className="text-label-lg leading-relaxed text-ink-mute">
        {translate('synthesis.import.description')}
      </p>

      {failure !== null && (
        <p
          role="status"
          className="mt-3 rounded-md border border-destructive/40 bg-background p-2 text-label-lg text-destructive"
        >
          {translateImportFailure(failure.reason)}
        </p>
      )}

      {preview !== null && (
        <div
          role="region"
          aria-label={translate('synthesis.import.previewTitle')}
          className="mt-3 rounded-md border border-saffron/40 bg-background p-3"
        >
          <h4 className="font-serif text-body font-semibold text-ink">
            {translate('synthesis.import.previewTitle')}
          </h4>
          <p className="mt-1 text-label text-ink-mute">
            {translate('synthesis.import.bundle', preview.source.bundleId, preview.source.bundleDigest)}
          </p>
          {preview.source.bundleVersion !== undefined && (
            <p className="text-label text-ink-faint">
              {translate('synthesis.import.bundleVersion', preview.source.bundleVersion)}
            </p>
          )}
          <p className="mt-1 text-label font-medium text-ink-soft">
            {translate(
              'synthesis.import.counts',
              String(preview.addCount),
              String(preview.skipCount),
              String(preview.refuseCount),
            )}
          </p>
          <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto">
            {preview.items.map((item) => (
              <PreviewRow key={item.key} item={item} />
            ))}
          </ul>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={handleAdd}
              disabled={preview.addCount === 0}
              className="min-h-touch rounded-md bg-saffron px-3 py-1 text-label-lg font-medium text-saffron-foreground transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-ring"
            >
              {translate('synthesis.import.add')}
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="min-h-touch rounded-md border border-border px-3 py-1 text-label-lg font-medium text-ink-soft transition-colors hover:bg-muted focus-ring"
            >
              {translate('synthesis.import.cancel')}
            </button>
          </div>
        </div>
      )}

      <ImportedList
        proposals={imported}
        onAccept={acceptProposal}
        onReject={rejectProposal}
      />
    </section>
  )
}
