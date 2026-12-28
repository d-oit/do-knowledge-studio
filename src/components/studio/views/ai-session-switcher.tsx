'use client'

import { useStudioStore } from '@/lib/studio/store'
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import {
  listSessions,
  createSession,
  deleteSession,
  getSession,
  setTurns,
} from '@/lib/studio/ai-session-repository'
import type { AiSessionDescriptor } from '@/lib/studio/ai-session-types'
import type { ChatMessage } from '@/lib/ai/types'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import { translate as confirmT } from '@/lib/i18n/messages/confirm'
import { ConfirmDialog } from '@/components/studio/ui/shared-primitives'
import { logger } from '@/lib/logging/logger'
import { turnsToMessages, messagesToTurns } from './ai-session-converters'
import { AiSessionLockedError } from '@/lib/studio/ai-session-at-rest'
import { useAtRestSessionStatus } from '@/lib/studio/use-at-rest-session'
import { AiSessionExportButton } from './ai-session-export-button'

/** Subsystem tag for AI-session-switcher logs. */
const log = logger.child({ area: 'ai' })

interface AiSessionSwitcherProps {
  /** Current chat messages — saved to the active session on change. */
  messages: ChatMessage[]
  /** Replace the chat messages (used when switching sessions). */
  onLoadMessages: (messages: ChatMessage[]) => void
  /**
   * True while a turn is streaming. Auto-save is deferred until the turn
   * settles so a partial answer is never persisted as a completed turn
   * (#1446 PR 3). Defaults to false (no turn in flight).
   */
  isLoading?: boolean
}

/** Logs and surfaces an async operation error to the user. */
const logError = (operation: string) => (error: unknown) => {
  log.error(`Failed to ${operation}`, { error })
  toast.error(aiT('ai.sessions.error', operation))
}

/** Session list state and operations for the switcher. */
const useSessionOperations = (
  messages: ChatMessage[],
  onLoadMessages: (messages: ChatMessage[]) => void,
  isLoading: boolean,
) => {
  const activeAiSessionId = useStudioStore((s) => s.activeAiSessionId)
  const setActiveAiSessionId = useStudioStore((s) => s.setActiveAiSessionId)
  const [sessions, setSessions] = useState<AiSessionDescriptor[]>([])
  const [loaded, setLoaded] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  // Workspace at-rest lock state (#1446 PR 3): while locked, session bodies are
  // unreadable, so listing, switching, and saving are all suspended.
  const atRestStatus = useAtRestSessionStatus()
  const isLocked = atRestStatus === 'locked'

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await listSessions())
    } catch (error) {
      logError('list AI sessions')(error)
    }
  }, [])

  useEffect(() => {
    if (isLocked) return
    void refreshSessions().then(() => {
      setLoaded(true)
    })
  }, [refreshSessions, isLocked])

  // Auto-save messages to the active session once no turn is in flight. Gating
  // on `isLoading` means a partial answer is never persisted as a completed
  // turn, and a stream aborted by a session switch is never written (#1446 PR 3).
  // Gating on `isLocked` avoids write-blocked errors while the workspace is locked.
  useEffect(() => {
    if (!activeAiSessionId || !loaded || isLoading || isLocked) return
    const turns = messagesToTurns(messages)
    void setTurns(activeAiSessionId, turns)
      .then(() => refreshSessions())
      .catch(logError('save AI session'))
  }, [messages, activeAiSessionId, loaded, isLoading, isLocked, refreshSessions])

  const handleNewSession = useCallback(async () => {
    try {
      const descriptor = await createSession()
      setActiveAiSessionId(descriptor.id)
      onLoadMessages([])
      await refreshSessions()
    } catch (error) {
      logError('create AI session')(error)
    }
  }, [setActiveAiSessionId, onLoadMessages, refreshSessions])

  const handleSwitchSession = useCallback(
    async (sessionId: string) => {
      try {
        const session = await getSession(sessionId)
        if (!session) return
        setActiveAiSessionId(sessionId)
        onLoadMessages(turnsToMessages(session.turns))
      } catch (error) {
        if (error instanceof AiSessionLockedError) {
          toast.error(aiT('ai.sessions.lockedError'))
          return
        }
        logError('switch AI session')(error)
      }
    },
    [setActiveAiSessionId, onLoadMessages],
  )

  const requestDeleteSession = useCallback(() => {
    if (!activeAiSessionId) return
    setShowDeleteConfirm(true)
  }, [activeAiSessionId])

  const confirmDeleteSession = useCallback(async () => {
    if (!activeAiSessionId) return
    setShowDeleteConfirm(false)
    try {
      await deleteSession(activeAiSessionId)
      setActiveAiSessionId(null)
      onLoadMessages([])
      await refreshSessions()
    } catch (error) {
      logError('delete AI session')(error)
    }
  }, [activeAiSessionId, setActiveAiSessionId, onLoadMessages, refreshSessions])

  const handleSelectChange = useCallback(
    (value: string) => {
      if (value) {
        void handleSwitchSession(value)
      } else {
        setActiveAiSessionId(null)
        onLoadMessages([])
      }
    },
    [handleSwitchSession, setActiveAiSessionId, onLoadMessages],
  )

  return {
    sessions,
    activeAiSessionId,
    isLocked,
    showDeleteConfirm,
    handleNewSession,
    requestDeleteSession,
    confirmDeleteSession,
    cancelDeleteSession: () => {
      setShowDeleteConfirm(false)
    },
    handleSelectChange,
  }
}

/** Session dropdown — shown when sessions exist, static label otherwise. */
const SessionDropdown = ({
  sessions,
  activeAiSessionId,
  onSelectChange,
}: {
  sessions: AiSessionDescriptor[]
  activeAiSessionId: string | null
  onSelectChange: (value: string) => void
}) => {
  if (sessions.length === 0) {
    return (
      <span className="flex-1 text-label-lg text-ink-mute">
        {aiT('ai.sessions.ephemeral')}
      </span>
    )
  }
  return (
    <select
      value={activeAiSessionId ?? ''}
      onChange={(e) => {
        onSelectChange(e.target.value)
      }}
      className="flex-1 rounded-md border border-border bg-background px-2 py-1 text-label-lg text-ink focus-ring min-h-touch"
      aria-label={aiT('ai.sessions.switchLabel')}
    >
      <option value="">{aiT('ai.sessions.ephemeral')}</option>
      {sessions.map((s) => (
        <option key={s.id} value={s.id}>
          {s.title} ({s.turnCount})
        </option>
      ))}
    </select>
  )
}

/** Icon button with consistent styling for session actions. */
const SessionActionButton = ({
  label,
  onClick,
  destructive = false,
  children,
}: {
  label: string
  onClick: () => void
  destructive?: boolean
  children: React.ReactNode
}) => (
  <button
    onClick={onClick}
    className={`flex min-h-touch min-w-touch items-center justify-center rounded-md border border-border p-1.5 text-ink-soft transition-colors hover:bg-muted hover:text-ink focus-ring${destructive ? ' hover:border-red-300 hover:text-red-600' : ''}`}
    aria-label={label}
    title={label}
  >
    {children}
  </button>
)

/**
 * Session switcher for the AI Harness (#1446, Plan 287 PR 2).
 *
 * Lists saved sessions, creates new ones, switches between them, and deletes
 * them. Messages are persisted to the active session via the IndexedDB
 * repository — survives reload and navigation.
 *
 * When no session is active (activeAiSessionId is null), the chat is
 * ephemeral: messages are not persisted.
 */
export const AiSessionSwitcher = ({
  messages,
  onLoadMessages,
  isLoading = false,
}: AiSessionSwitcherProps) => {
  const {
    sessions,
    activeAiSessionId,
    isLocked,
    showDeleteConfirm,
    handleNewSession,
    requestDeleteSession,
    confirmDeleteSession,
    cancelDeleteSession,
    handleSelectChange,
  } = useSessionOperations(messages, onLoadMessages, isLoading)

  const activeSession = sessions.find((s) => s.id === activeAiSessionId)

  // While the workspace is encrypted and locked, session bodies are unreadable:
  // show the locked notice instead of the session controls (#1446 PR 3).
  if (isLocked) {
    return (
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <MessageSquare className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
        <span className="flex-1 text-label-lg text-ink-mute">{aiT('ai.sessions.locked')}</span>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 border-b border-border px-4 py-2">
      <MessageSquare className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
      <SessionDropdown
        sessions={sessions}
        activeAiSessionId={activeAiSessionId}
        onSelectChange={handleSelectChange}
      />
      <SessionActionButton
        label={aiT('ai.sessions.new')}
        onClick={() => void handleNewSession()}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </SessionActionButton>
      {activeSession && (
        <AiSessionExportButton sessionId={activeSession.id} disabled={isLoading} />
      )}
      {activeSession && (
        <SessionActionButton
          label={aiT('ai.sessions.delete')}
          onClick={requestDeleteSession}
          destructive
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </SessionActionButton>
      )}
      <ConfirmDialog
        open={showDeleteConfirm}
        onConfirm={() => void confirmDeleteSession()}
        onCancel={cancelDeleteSession}
        title={confirmT('confirm.deleteAiSession.title')}
        body={confirmT('confirm.deleteAiSession.body', activeSession?.title ?? '')}
        confirmLabel={confirmT('confirm.deleteAiSession.confirm')}
        destructive
      />
    </div>
  )
}
