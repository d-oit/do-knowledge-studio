/**
 * Orchestration of one opt-in web-research turn (#1459).
 *
 * Kept out of `use-ai-harness-chat.ts` so the send pipeline stays within its
 * size budget and the ordering rules below are unit-testable without a DOM:
 *
 * 1. Extract the URLs the user's prompt contains (an opt-in per turn, never a
 *    standing crawl permission).
 * 2. Build and persist the **draft** receipt BEFORE the first request leaves
 *    the browser. If the fetch hangs or the tab closes, the attempt is still
 *    auditable.
 * 3. Fetch every URL through the existing SSRF guard and persist the exact
 *    outcome (fetched / failed / refused).
 * 4. Let the caller assemble the outgoing prompt from those results, then mark
 *    — from the same selector the prompt builder uses — which bounded snippets
 *    actually entered it and whether they left the device.
 *
 * Failures to persist never lose the turn's messages: a receipt is evidence,
 * not a precondition for answering. Nothing here invents a status: a source the
 * fetch never returned stays `discovered`.
 */

import { logger } from '@/lib/logging/logger'
import { extractUrls, fetchUrls, type ResearchResult } from './research'
import {
  applyFetchOutcome,
  createDraftReceipt,
  markContextIncluded,
  type ResearchReceipt,
} from './research-receipt'

/** Subsystem tag for research-turn logs. */
const log = logger.child({ area: 'ai' })

/** Options for {@link runResearchTurn}. */
export interface ResearchTurnOptions<T> {
  /** The prompt text the user is about to send. */
  text: string
  /** Provider label the prompt is addressed to (never a credential). */
  provider: string
  /** Durable session the turn belongs to, when there is one. */
  sessionId: string | null
  /** The turn (user message) id this receipt belongs to. */
  turnId: string | null
  /** Whether bounded excerpts may be retained (explicit user consent). */
  retainExcerpts: boolean
  /** Whether the assembled prompt goes to a provider off this device. */
  providerDisclosed: boolean
  /** Aborts the fetches and the prompt build. */
  signal?: AbortSignal
  /** Persists a receipt snapshot; called before the fetch and after each step. */
  persist: (receipt: ResearchReceipt) => Promise<void>
  /** Assembles the outgoing messages from the fetched results. */
  buildMessages: (results: ResearchResult[]) => Promise<T>
  /** Reports how many URLs are about to be fetched. */
  onFetchStart?: (count: number) => void
}

/** What one research turn produced. */
export interface ResearchTurnOutcome<T> {
  /** The messages returned by the caller's `buildMessages`. */
  messages: T
  /** The final receipt, or null when the prompt contained no URL. */
  receipt: ResearchReceipt | null
  /** Sources whose fetch failed or was refused. */
  failedCount: number
  /** URLs the turn attempted to fetch. */
  attemptedCount: number
}

/** Persists one snapshot, reporting a storage failure without failing the turn. */
const persistSnapshot = async (
  persist: (receipt: ResearchReceipt) => Promise<void>,
  receipt: ResearchReceipt,
): Promise<void> => {
  try {
    await persist(receipt)
  } catch (error) {
    log.error('Failed to persist research receipt', { error })
  }
}

/** Counts sources that did not produce usable evidence. */
const countFailed = (receipt: ResearchReceipt): number =>
  receipt.sources.filter((source) => source.status === 'failed' || source.status === 'refused').length

/**
 * Runs one research turn. See the module docstring for the ordering contract.
 *
 * Returns the caller's messages plus the receipt; the turn itself decides what
 * to do with an abort, because the caller owns the transcript.
 */
export const runResearchTurn = async <T>(
  options: ResearchTurnOptions<T>,
): Promise<ResearchTurnOutcome<T>> => {
  const urls = extractUrls(options.text)
  if (urls.length === 0) {
    return {
      messages: await options.buildMessages([]),
      receipt: null,
      failedCount: 0,
      attemptedCount: 0,
    }
  }

  const draft = createDraftReceipt({
    query: options.text,
    provider: options.provider,
    sessionId: options.sessionId,
    turnId: options.turnId,
    urls,
    retainExcerpts: options.retainExcerpts,
  })
  // Before the first request: the attempt is auditable even if nothing returns.
  await persistSnapshot(options.persist, draft)
  options.onFetchStart?.(draft.sources.length)

  const results = await fetchUrls(urls, options.signal)
  const settled = applyFetchOutcome(draft, results)
  await persistSnapshot(options.persist, settled)

  // The caller's builder throws on abort, so "context-included" is only ever
  // recorded for a prompt that really was assembled.
  const messages = await options.buildMessages(results)
  const finalized = markContextIncluded(settled, results, {
    providerDisclosed: options.providerDisclosed,
  })
  await persistSnapshot(options.persist, finalized)

  return {
    messages,
    receipt: finalized,
    failedCount: countFailed(finalized),
    attemptedCount: draft.sources.length,
  }
}
