'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, RotateCcw, Save } from 'lucide-react'
import { createEditorKeydownListener } from './editor-shortcut-listener'
import type { EditorDraftStatus } from './use-editor-draft'
import type { Entity } from '@/lib/studio/types'
import { translate as editorT } from '@/lib/i18n/messages/editor'

// --- Constants ---

/** Available editor layout modes for the mode selector. */
const EDIT_MODES = ['edit', 'preview', 'split'] as const
type EditMode = (typeof EDIT_MODES)[number]

/** How long the visual "Saved to library" beat stays visible after a commit. */
const SAVED_BEAT_MS = 2500

/**
 * Localized labels for the mode radio group, keyed by mode. A Map rather
 * than a Record: the mode comes in as a variable, and Codacy's
 * object-injection rule rejects variable-key Record lookups.
 */
const MODE_LABELS = new Map<EditMode, string>([
  ['edit', editorT('editor.mode.edit')],
  ['preview', editorT('editor.mode.preview')],
  ['split', editorT('editor.mode.split')],
])

// --- Types ---

interface UseEditorKeyboardShortcutsParams {
  handleFormat: (command: string) => void
  handleSave: () => void
}

interface EditorModeSelectorProps {
  editMode: EditMode
  onEditModeChange: (mode: EditMode) => void
}

interface EditorStatusBarProps {
  wordCount: number
  charCount: number
  isDirty: boolean
  draftStatus: EditorDraftStatus
  editing: Entity | null
  onDiscard: () => void
  onSave: () => void
  nameValid: boolean
  /** Immediate retry of a failed draft write; shown only in the error state. */
  onRetry?: () => void
  /**
   * Commit counter: bumped by the save flow on every successful library
   * commit. The saved beat keys off this, not off field equality, so undoing
   * an edit back to the stored state never claims a save (plan 264 #15).
   */
  saveSignal?: number
}

// --- Hook: useEditorKeyboardShortcuts ---

/** Registers Ctrl/Cmd+B/I/K/S keyboard shortcuts for the editor. */
export const useEditorKeyboardShortcuts = ({
  handleFormat,
  handleSave,
}: UseEditorKeyboardShortcutsParams) => {
  useEffect(() => {
    const listener = createEditorKeydownListener({ handleFormat, handleSave })
    document.addEventListener('keydown', listener)
    return () => { document.removeEventListener('keydown', listener) }
  }, [handleFormat, handleSave])
}

// --- Component: EditorModeSelector ---

/** Radio-group toggle for switching between edit, preview, and split modes. */
export const EditorModeSelector = ({ editMode, onEditModeChange }: EditorModeSelectorProps) => {
  const modeGroupRef = useRef<HTMLDivElement>(null)

  return (
    <div
      ref={modeGroupRef}
      className="mb-4 flex items-center gap-2 border-b border-border pb-2"
      role="radiogroup"
      aria-label={editorT('editor.mode.groupLabel')}
      onKeyDown={(e) => {
        const currentIdx = EDIT_MODES.indexOf(editMode)
        let nextIdx = -1
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault()
          nextIdx = (currentIdx + 1) % EDIT_MODES.length
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault()
          nextIdx = (currentIdx - 1 + EDIT_MODES.length) % EDIT_MODES.length
        }
        if (nextIdx >= 0) {
          // Determine next mode via ternary to avoid bracket notation (Codacy Object Injection Sink)
          onEditModeChange(nextIdx === 0 ? 'edit' : nextIdx === 1 ? 'preview' : 'split')
          // Per ARIA radiogroup pattern, arrow keys must move focus to the newly selected radio
          const group = modeGroupRef.current
          if (group) {
            group
              .querySelectorAll<HTMLButtonElement>('[role="radio"]')
              .forEach((btn, idx) => {
                if (idx === nextIdx) btn.focus()
              })
          }
        }
      }}
    >
      {EDIT_MODES.map((mode) => (
        <button
          key={mode}
          role="radio"
          type="button"
          tabIndex={editMode === mode ? 0 : -1}
          aria-checked={editMode === mode}
          onClick={() => { onEditModeChange(mode) }}
          className={`rounded px-2.5 min-h-touch min-w-touch text-label font-medium transition-colors focus-ring ${editMode === mode ? 'bg-muted text-ink' : 'text-ink-mute hover:bg-muted/50'}`}
        >
          {MODE_LABELS.get(mode)}
        </button>
      ))}
    </div>
  )
}

// --- Component: EditorStatusBar ---

/** Sticky bottom bar showing word count, draft status, and save/discard actions. */
export const EditorStatusBar = ({
  wordCount,
  charCount,
  isDirty,
  draftStatus,
  editing,
  onDiscard,
  onSave,
  nameValid,
  onRetry,
  saveSignal = 0,
}: EditorStatusBarProps) => {
  // Visual-only beat after a library commit (#critique editor P1): the
  // announcer already tells screen readers, so this span is aria-hidden.
  // Fires only when `saveSignal` advances (an actual commit) and disables
  // itself while the fields are dirty again, so a mid-save edit cannot show a
  // stale "saved". An undo back to the stored state changes no signal
  // (plan 264 #15). The ref starts at the mounted value: never on mount.
  const [showSavedBeat, setShowSavedBeat] = useState(false)
  const prevSignalRef = useRef(saveSignal)
  useEffect(() => {
    const advanced = saveSignal > prevSignalRef.current
    prevSignalRef.current = saveSignal
    if (!advanced) return
    setShowSavedBeat(true)
    const timer = setTimeout(() => { setShowSavedBeat(false) }, SAVED_BEAT_MS)
    return () => { clearTimeout(timer) }
  }, [saveSignal])

  return (
    // Solid paper, not the banned frosted glass: the hairline top border and
    // stickiness carry the separation. Rows wrap on narrow viewports instead
    // of squeezing counters, status, and actions onto one line.
    <div className="sticky bottom-0 -mx-6 mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-background px-6 py-3 lg:-mx-10 lg:px-10">
      <div className="flex flex-wrap items-center gap-3 text-label text-ink-faint">
        <span>{wordCount} {editorT('editor.status.words')}</span>
        <span aria-hidden="true">&middot;</span>
        <span>{charCount} {editorT('editor.status.chars')}</span>
        {/* Live region for status transitions only (#856): the counters above are
            deliberately outside it, so a screen reader hears the status change
            rather than the whole bar on every keystroke. The states are distinct
            on purpose (#1336): unsaved library changes, a recoverable localStorage
            draft, session-only editing under at-rest encryption, and a write
            failure are different facts and never collapse into one label. The
            states that can lose work wear the warning/destructive chips — they
            must out-shout the word counters beside them. */}
        <span role="status" aria-live="polite" aria-atomic="true" className="flex flex-wrap items-center gap-2">
          {isDirty && (
            <>
              <span aria-hidden="true">&middot;</span>
              <span className="text-saffron-deep">{editorT('editor.status.unsavedChanges')}</span>
            </>
          )}
          {draftStatus === 'saved' && (
            <>
              <span aria-hidden="true">&middot;</span>
              <span className="flex items-center gap-1 text-sage">
                <Check className="h-3 w-3" aria-hidden="true" />
                {editorT('editor.status.draftSaved')}
              </span>
            </>
          )}
          {draftStatus === 'session-only' && (
            <>
              <span aria-hidden="true">&middot;</span>
              <span
                className="flex items-center gap-1 rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-label font-medium text-warning-foreground"
                title={editorT('editor.status.sessionOnly')}
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {editorT('editor.status.sessionOnlyShort')}
                <span className="sr-only">{editorT('editor.status.sessionOnly')}</span>
              </span>
            </>
          )}
          {draftStatus === 'error' && (
            <>
              <span aria-hidden="true">&middot;</span>
              <span className="flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-label font-medium text-destructive">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {editorT('editor.status.draftError')}
              </span>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="flex min-h-touch items-center gap-1 rounded-md px-2 text-label font-medium text-destructive underline-offset-2 transition-colors hover:bg-destructive/10 hover:underline focus-ring"
                  aria-label={editorT('editor.action.retryAria')}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  {editorT('editor.action.retry')}
                </button>
              )}
            </>
          )}
        </span>
        {!isDirty && showSavedBeat && (
          <span aria-hidden="true" className="flex items-center gap-1 text-label font-medium text-sage">
            <Check className="h-3 w-3" />
            {editorT('editor.status.savedToLibrary')}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        {editing && (
          <button
            onClick={onDiscard}
            className="rounded-md border border-border px-3 py-1.5 text-label-lg font-medium text-ink-soft transition-colors hover:bg-destructive/10 hover:text-destructive focus-ring min-h-touch"
          >
            {editorT('editor.action.discard')}
          </button>
        )}
        <button
          onClick={onSave}
          disabled={!nameValid}
          className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-label-lg font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 press-scale focus-ring min-h-touch"
        >
          <Save className="h-3.5 w-3.5" />
          {editing ? editorT('editor.action.commit') : editorT('editor.action.saveNew')}
        </button>
      </div>
    </div>
  )
}
