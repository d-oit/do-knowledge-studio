'use client'

/**
 * Draft persistence for the AI Harness composer (#1446, Plan 287 PR 3).
 *
 * The in-progress composer text is persisted per session, separately from
 * completed turns, so an interrupted composition survives reload and navigation
 * without being mistaken for a sent message. Drafts carry a monotonic
 * `revision` (incremented by the repository inside a single IndexedDB
 * transaction, which the browser serializes across tabs), so the latest writer
 * is always the one restored on switch/reload.
 *
 * Behavior:
 * - Typing saves a debounced draft for the active session.
 * - Switching sessions persists the outgoing session's in-progress input, then
 *   restores the incoming session's latest draft.
 * - Clearing the composer (e.g. after a send) removes the draft immediately.
 * - With no active session the composer is ephemeral: nothing is persisted.
 * - While the workspace is encrypted and locked, draft reads/writes are skipped
 *   (the repository fails closed); this hook logs and never crashes the composer.
 *
 * This hook is deliberately separate from `useAiHarnessChat` to keep both under
 * the file-size budget and independently testable.
 */

import { useEffect, useRef } from 'react'
import { deleteDraft, getDraft, saveDraft } from '@/lib/studio/ai-session-repository'
import {
  AiSessionLockedError,
  AiSessionWriteBlockedError,
} from '@/lib/studio/ai-session-at-rest'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for AI-session draft logs. */
const log = logger.child({ area: 'ai' })

/** Debounce before persisting a draft, so keystrokes don't each write IndexedDB. */
export const DRAFT_SAVE_DEBOUNCE_MS = 500

export interface UseAiSessionDraftOptions {
  /**
   * Active session ID, or null/undefined for an ephemeral (unsaved)
   * conversation. Undefined is normalized to null so a store selector that
   * returns undefined (e.g. a partial mock) never triggers a draft load.
   */
  sessionId: string | null | undefined
  /** Current composer text (owned by `useAiHarnessChat`). */
  input: string
  /** Composer setter (owned by `useAiHarnessChat`). */
  setInput: (value: string) => void
  /** Debounce override, primarily for tests. */
  debounceMs?: number
}

/**
 * Draft persistence is best-effort: a locked workspace or a blocked write is an
 * expected state, not a crash. Lock/write-blocked errors are logged at debug
 * level; anything unexpected is logged as an error. Nothing is rethrown.
 */
const handleDraftError = (operation: string) => (error: unknown): void => {
  if (
    error instanceof AiSessionLockedError ||
    error instanceof AiSessionWriteBlockedError
  ) {
    log.debug(`Draft ${operation} skipped while the workspace is locked`)
    return
  }
  log.error(`Draft ${operation} failed`, { error })
}

export const useAiSessionDraft = ({
  sessionId: rawSessionId,
  input,
  setInput,
  debounceMs = DRAFT_SAVE_DEBOUNCE_MS,
}: UseAiSessionDraftOptions): void => {
  // Normalize undefined -> null so "no active session" is a single value.
  const sessionId = rawSessionId ?? null
  // Latest render values, read inside async callbacks so a stale closure never
  // saves text into the wrong session. Updated after commit, before the effects
  // below that consume it.
  const latestRef = useRef({ sessionId, input })
  useEffect(() => {
    latestRef.current = { sessionId, input }
  })
  // What is already persisted for the current session, to skip no-op writes and
  // to avoid re-saving a just-loaded draft back to storage.
  const persistedRef = useRef<{ sessionId: string | null; content: string }>({
    sessionId: null,
    content: '',
  })
  // Starts at null so the first effect run always processes the initial session:
  // a mount with an already-active session (e.g. after reload) must still load
  // its draft. A null previous session never triggers an outgoing save.
  const prevSessionRef = useRef<string | null>(null)

  // On session switch: persist the outgoing session's in-progress input, then
  // restore the incoming session's latest draft (highest revision wins).
  useEffect(() => {
    const prev = prevSessionRef.current
    if (prev === sessionId) return
    prevSessionRef.current = sessionId

    const outgoing = latestRef.current.input
    if (
      prev !== null &&
      outgoing.trim() !== '' &&
      !(persistedRef.current.sessionId === prev && persistedRef.current.content === outgoing)
    ) {
      void saveDraft(prev, outgoing).catch(handleDraftError('save'))
    }

    if (sessionId === null) {
      persistedRef.current = { sessionId: null, content: '' }
      setInput('')
      return
    }
    // Capture the input at load start so a resolution that arrives after the
    // user has typed (or after another switch) never clobbers newer text.
    const inputAtLoadStart = latestRef.current.input
    void getDraft(sessionId)
      .then((draft) => {
        if (
          latestRef.current.sessionId !== sessionId ||
          latestRef.current.input !== inputAtLoadStart
        ) {
          return
        }
        const content = draft?.content ?? ''
        persistedRef.current = { sessionId, content }
        setInput(content)
      })
      .catch(handleDraftError('load'))
  }, [sessionId, setInput])

  // Persist the current input for the active session. Empty input removes the
  // draft immediately (a send clears the composer); non-empty input is debounced.
  useEffect(() => {
    if (sessionId === null) return
    const persisted = persistedRef.current
    if (persisted.sessionId === sessionId && persisted.content === input) return

    if (input.trim() === '') {
      // Cleared composer: drop the stored draft, but only if this session had one.
      if (persisted.sessionId === sessionId && persisted.content !== '') {
        void deleteDraft(sessionId)
          .then(() => {
            persistedRef.current = { sessionId, content: '' }
          })
          .catch(handleDraftError('delete'))
      }
      return
    }

    const timer = setTimeout(() => {
      // Guard against a stale save: only persist if nothing changed since scheduling.
      if (latestRef.current.sessionId !== sessionId || latestRef.current.input !== input) return
      void saveDraft(sessionId, input)
        .then(() => {
          persistedRef.current = { sessionId, content: input }
        })
        .catch(handleDraftError('save'))
    }, debounceMs)
    return () => {
      clearTimeout(timer)
    }
  }, [input, sessionId, debounceMs])
}
