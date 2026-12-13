'use client'

/**
 * Home section listing unfinished new-note drafts (#1340).
 *
 * The rows come from validated localStorage records (`entityId: null` means a
 * new note that was never committed). Resume hands the record to the editor
 * keeping its original storage id; Discard is confirm-gated and removes the
 * record directly — the editor is not mounted from Home, so no flush can
 * resurrect it afterwards (the #1336 forget-before-remove contract's
 * single-writer case). The section disappears when nothing qualifies, and
 * encrypted workspaces yield no rows because draft storage refuses plaintext
 * reads there.
 */
import { useCallback, useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import {
  listUnfinishedNewNoteDrafts,
  removeDraft,
  type EditorDraft,
} from '@/lib/editor'
import { useStudioStore } from '@/lib/studio/store'
import { ConfirmDialog } from '../ui/shared-primitives'
import { translate as homeT } from '@/lib/i18n/messages/home'
import { draftDisplayLabel } from './draft-row-label'
import { formatRelativeTime } from './relative-time'

/** Lists drafts fresh from storage; called on mount and after each discard. */
const readDrafts = (): EditorDraft[] => listUnfinishedNewNoteDrafts()

/** Home section with one Resume/Discard row per unfinished draft. */
export const ResumeDraftsSection = () => {
  const startResumeDraft = useStudioStore((s) => s.startResumeDraft)
  // Drafts live in localStorage, which the server render cannot read:
  // populate after mount so the hydration pass matches the server's empty
  // section (same pattern as the type-progress bars).
  const [drafts, setDrafts] = useState<EditorDraft[]>([])
  const [discardTargetId, setDiscardTargetId] = useState<string | null>(null)

  useEffect(() => {
    setDrafts(readDrafts())
  }, [])

  const openDiscardConfirm = useCallback((id: string) => {
    setDiscardTargetId(id)
  }, [])

  const closeDiscardConfirm = useCallback(() => {
    setDiscardTargetId(null)
  }, [])

  const confirmDiscard = useCallback(() => {
    if (!discardTargetId) return
    removeDraft(discardTargetId)
    setDrafts(readDrafts())
    setDiscardTargetId(null)
  }, [discardTargetId])

  if (drafts.length === 0) return null

  return (
    <section
      className="mb-8 animate-in fade-in duration-300 motion-reduce:animate-none"
      aria-labelledby="resume-drafts-heading"
      data-testid="resume-drafts-section"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 id="resume-drafts-heading" className="font-serif text-lg font-semibold text-ink">
          {homeT('home.drafts.title')}
        </h2>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {drafts.map((draft) => (
          <li
            key={draft.id}
            data-testid="resume-draft-row"
            className="flex items-center gap-3 px-4 py-2"
          >
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 break-words text-body font-semibold text-ink">
                {draftDisplayLabel(draft)}
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-label text-ink-faint">
                <Clock className="h-3 w-3" />
                {formatRelativeTime(draft.updatedAt)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => { startResumeDraft(draft) }}
              className="flex min-h-touch min-w-touch items-center rounded-md px-2.5 text-label-lg font-semibold text-saffron-deep transition-colors hover:bg-saffron-soft/50 hover:text-saffron focus-ring"
            >
              {homeT('home.drafts.resume')}
            </button>
            <button
              type="button"
              onClick={() => { openDiscardConfirm(draft.id) }}
              className="flex min-h-touch min-w-touch items-center rounded-md px-2.5 text-label-lg font-medium text-ink-mute transition-colors hover:bg-red-600/10 hover:text-red-600 focus-ring"
            >
              {homeT('home.drafts.discard')}
            </button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={discardTargetId !== null}
        onConfirm={confirmDiscard}
        onCancel={closeDiscardConfirm}
        title={homeT('home.drafts.discard.title')}
        body={homeT('home.drafts.discard.body')}
        confirmLabel={homeT('home.drafts.discard.confirm')}
        destructive
      />
    </section>
  )
}
