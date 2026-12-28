'use client'

/**
 * Opt-in export button for the active AI session (#1446, Plan 287 PR 3).
 *
 * Export is an explicit user action — nothing here runs automatically. The
 * button loads the active session (decrypting its body when the workspace is
 * unlocked) and downloads it as JSON or Markdown. While the workspace is
 * encrypted and locked the body cannot be read, so the export surfaces the
 * locked message instead of failing silently.
 */

import { useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { getSession } from '@/lib/studio/ai-session-repository'
import { AiSessionLockedError } from '@/lib/studio/ai-session-at-rest'
import {
  buildSessionExport,
  type AiSessionExportFormat,
} from '@/lib/studio/ai-session-export'
import { downloadFile } from './download'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for AI-session export logs. */
const log = logger.child({ area: 'ai' })

interface AiSessionExportButtonProps {
  /** The active session to export. */
  sessionId: string
  /** Disables the button (e.g. while a turn is streaming or the workspace is locked). */
  disabled?: boolean
}

export const AiSessionExportButton = ({
  sessionId,
  disabled = false,
}: AiSessionExportButtonProps) => {
  const [format, setFormat] = useState<AiSessionExportFormat>('markdown')

  const handleExport = async (): Promise<void> => {
    try {
      const session = await getSession(sessionId)
      if (!session) return
      const out = buildSessionExport(session, format)
      downloadFile(out.filename, out.content, out.mimeType)
      toast.success(
        aiT(
          'ai.sessions.exported',
          format === 'json'
            ? aiT('ai.sessions.exportFormatJson')
            : aiT('ai.sessions.exportFormatMarkdown'),
        ),
      )
    } catch (error) {
      if (error instanceof AiSessionLockedError) {
        toast.error(aiT('ai.sessions.lockedError'))
        return
      }
      log.error('Failed to export AI session', { error })
      toast.error(aiT('ai.sessions.exportError'))
    }
  }

  return (
    <div className="flex items-center gap-1">
      <select
        value={format}
        onChange={(e) => {
          setFormat(e.target.value as AiSessionExportFormat)
        }}
        className="rounded-md border border-border bg-background px-1.5 py-1 text-label-lg text-ink focus-ring min-h-touch"
        aria-label={aiT('ai.sessions.exportFormat')}
        disabled={disabled}
      >
        <option value="markdown">{aiT('ai.sessions.exportFormatMarkdown')}</option>
        <option value="json">{aiT('ai.sessions.exportFormatJson')}</option>
      </select>
      <button
        type="button"
        onClick={() => {
          void handleExport()
        }}
        disabled={disabled}
        className="flex min-h-touch min-w-touch items-center justify-center rounded-md border border-border p-1.5 text-ink-soft transition-colors hover:bg-muted hover:text-ink focus-ring disabled:opacity-40"
        aria-label={aiT('ai.sessions.export')}
        title={aiT('ai.sessions.export')}
      >
        <Download className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
