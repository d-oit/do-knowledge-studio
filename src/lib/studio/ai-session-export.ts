/**
 * Opt-in export of a saved AI session as JSON or Markdown (#1446, Plan 287 PR 3).
 *
 * Export is an explicit user action — nothing here runs automatically, and a
 * saved transcript never becomes a Studio entity, chat source, or sync record.
 * The builders are pure (no DOM): the caller decides how to deliver the file.
 *
 * Privacy: the export carries the descriptor and turns only. Provider secrets,
 * API keys, and decrypted key material are never part of a session record, so
 * they cannot appear here. `ChatReplyMeta` contributes attribution only.
 */

import { translate } from '@/lib/i18n/messages/ai'
import type { AiSession, AiTurn } from './ai-session-types'

/** Format marker so a future importer can reject unknown versions. */
export const AI_SESSION_EXPORT_FORMAT = 'dks-ai-session'
/** Version of the export envelope shape. */
export const AI_SESSION_EXPORT_VERSION = 1

/** Supported export formats. */
export type AiSessionExportFormat = 'json' | 'markdown'

/** A ready-to-deliver export file. */
export interface AiSessionExport {
  filename: string
  content: string
  mimeType: string
}

const JSON_MIME = 'application/json'
const MARKDOWN_MIME = 'text/markdown'
/** Length of the `YYYY-MM-DD` prefix of an ISO 8601 timestamp. */
const ISO_DATE_LENGTH = 10
/** Fallback filename slug when the title carries no usable characters. */
const FALLBACK_SLUG = 'ai-session'
/** Characters removed when slugifying a title for a filename. */
const SLUG_INVALID_CHARS = /[^a-z0-9]+/g
const SLUG_EDGE_DASHES = /^-+|-+$/g

/** Lowercase, dash-separated filename slug for a session title. */
const slugify = (title: string): string => {
  const slug = title
    .toLowerCase()
    .replace(SLUG_INVALID_CHARS, '-')
    .replace(SLUG_EDGE_DASHES, '')
  return slug === '' ? FALLBACK_SLUG : slug
}

/** Serializes a session to a versioned JSON document. */
export const sessionToJson = (session: AiSession): string =>
  JSON.stringify(
    {
      format: AI_SESSION_EXPORT_FORMAT,
      formatVersion: AI_SESSION_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      session: {
        descriptor: session.descriptor,
        turns: session.turns,
      },
    },
    null,
    2,
  )

/** One Markdown section per turn, with role, timestamp, and attribution. */
const turnToMarkdown = (turn: AiTurn): string => {
  const roleLabel =
    turn.role === 'assistant' ? translate('ai.chat.roles.assistant') : translate('ai.chat.roles.user')
  const heading = `## ${roleLabel.replace(/:\s*$/, '')} · ${turn.timestamp}`
  const attribution =
    turn.role === 'assistant' && turn.replyMeta !== undefined
      ? `\n\n_${translate('ai.chat.replyMeta.requestedTarget')}: ${turn.replyMeta.requestedTarget} · ${turn.replyMeta.provider}_`
      : ''
  return `${heading}\n\n${turn.content}${attribution}`
}

/** Serializes a session to a human-readable Markdown document. */
export const sessionToMarkdown = (session: AiSession): string => {
  const header = `# ${session.descriptor.title}\n\n_Exported ${new Date().toISOString()} · ${session.descriptor.turnCount} turns_`
  const body = session.turns.map(turnToMarkdown).join('\n\n')
  return body === '' ? `${header}\n` : `${header}\n\n${body}\n`
}

/** Builds a downloadable export for a session in the requested format. */
export const buildSessionExport = (
  session: AiSession,
  format: AiSessionExportFormat,
): AiSessionExport => {
  const slug = slugify(session.descriptor.title)
  const date = session.descriptor.updatedAt.slice(0, ISO_DATE_LENGTH)
  const base = `${slug}-${date}`
  if (format === 'json') {
    return { filename: `${base}.json`, content: sessionToJson(session), mimeType: JSON_MIME }
  }
  return { filename: `${base}.md`, content: sessionToMarkdown(session), mimeType: MARKDOWN_MIME }
}
