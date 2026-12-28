/**
 * Domain types for durable AI Harness sessions (#1446, Plan 287 PR 1).
 *
 * These types define the persisted shape of AI conversation sessions. They
 * are deliberately separate from the canonical knowledge corpus — a saved
 * AI transcript is a working session, not a Studio entity, and must never
 * automatically enter chat sources, sync, or the knowledge graph.
 *
 * Privacy: no provider secrets, API keys, or decrypted key material appears
 * in any persisted descriptor. `ChatReplyMeta` is safe to persist (it carries
 * only provider-reported attribution, never prompt content or raw bodies).
 */

import type { ChatReplyMeta } from '@/lib/ai/types'

/** Current schema version for persisted AI session records. */
export const AI_SESSION_SCHEMA_VERSION = 1

/** One message turn within an AI session. */
export interface AiTurn {
  /** Unique turn identifier. */
  id: string
  /** Message role. System prompts are not persisted as turns. */
  role: 'user' | 'assistant'
  /** Message text content. */
  content: string
  /** ISO 8601 timestamp when the turn was recorded. */
  timestamp: string
  /**
   * Provider attribution for assistant turns. Snapshotted at dispatch time;
   * never carries secrets or prompt content. Absent on user turns.
   */
  replyMeta?: ChatReplyMeta
  /**
   * Source citations for assistant turns (entity IDs referenced in the
   * reply). Absent when the reply cited no local sources.
   */
  citations?: string[]
  /**
   * True when this assistant turn was interrupted mid-stream (aborted before
   * completion). Restored sessions show an explicit "Interrupted" state with
   * Retry — never auto-resume network activity (#1446 audit follow-up).
   */
  interrupted?: boolean
}

/** Metadata descriptor for a saved AI session. */
export interface AiSessionDescriptor {
  /** Unique session identifier. */
  id: string
  /** User-assigned or auto-generated session title. */
  title: string
  /** ISO 8601 creation timestamp. */
  createdAt: string
  /** ISO 8601 last-modified timestamp. */
  updatedAt: string
  /** Number of turns in the session. */
  turnCount: number
  /** Schema version for migration support. */
  schemaVersion: number
}

/** A saved AI session: descriptor + ordered turns. */
export interface AiSession {
  /** Session metadata. */
  descriptor: AiSessionDescriptor
  /** Ordered conversation turns. */
  turns: AiTurn[]
}

/**
 * The current draft input for a session, persisted separately from completed
 * turns so an interrupted composition survives reload without being mistaken
 * for a sent message.
 */
export interface AiSessionDraft {
  /** Session this draft belongs to. */
  sessionId: string
  /** Draft text content. */
  content: string
  /** ISO 8601 last-edited timestamp. */
  updatedAt: string
  /** Monotonic revision counter for conflict detection. */
  revision: number
}
