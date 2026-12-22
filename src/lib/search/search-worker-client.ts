/**
 * Asynchronous Search Worker Client with graceful fallback to synchronous in-memory search
 * for environments without Web Worker support (SSR, Node/Vitest, legacy browsers).
 *
 * Lexical `searchAsync` runs through the Web Worker when available. Semantic
 * `searchSemantic` (N1, Issue #751) deliberately executes in-process on the
 * main thread: the worker's dynamic `import('@huggingface/transformers')`
 * never resolves under Turbopack's module-worker bundling (dev and prod),
 * which left semantic requests pending forever without any network activity.
 * Running the shared vector store on the main thread resolves reliably and
 * retains the lexical fallback contract.
 */

import { abortError } from '@/lib/abort'
import type { Entity, Claim } from '@/lib/studio/types'
import { logger } from '@/lib/logging/logger'
import { search, type SearchResult } from './retrieval'
import {
  semanticSearch as vectorStoreSemanticSearch,
  type SemanticSearchOutcome,
  type SemanticDocFilter,
} from './vector-store'
import type { SearchWorkerRequest, SearchWorkerResponse } from './search-worker'

/** Subsystem tag for search-worker logs. */
const log = logger.child({ area: 'search' })

export type { SemanticSearchOutcome, SemanticDocFilter } from './vector-store'

let transactionSequence = 0

/** Generates a unique transaction ID for worker message correlation without weak RNG. */
const generateTransactionId = (): string => {
  transactionSequence += 1
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${transactionSequence}-${crypto.randomUUID()}`
  }
  return `tx-${Date.now()}-${transactionSequence}`
}

/** Pending request bookkeeping plus a detach hook for the abort listener. */
interface PendingRequest {
  resolve: (results: SearchResult[]) => void
  reject: (error: Error) => void
  corpusRevision: number
  /** Detach the abort listener; invoked once the request settles. */
  cleanup?: () => void
  /** Timer that bounds the request; cleared once it settles. */
  timer?: ReturnType<typeof setTimeout>
}

/** Copy carried by search-abort errors (message text is diagnostic). */
const SEARCH_ABORTED_MESSAGE = 'Search aborted'

/** The error thrown when the worker fails to respond within the timeout. */
const timeoutError = (): Error => new DOMException('Search worker timed out', 'TimeoutError')

/**
 * Maximum time a worker request may stay in flight before it is treated as
 * failed. A silent worker (e.g. the chunk never loads in a dev server) would
 * otherwise leave `searchAsync` pending forever; this bound lets callers fall
 * back to synchronous search so the local-first chat always answers.
 */
export const SEARCH_WORKER_TIMEOUT_MS = 3000

/** Client for executing off-thread lexical search queries via a Web Worker. */
export class SearchWorkerClient {
  private worker: Worker | null = null
  private pendingRequests = new Map<string, PendingRequest>()
  /**
   * Corpus last posted to the worker, by reference. The worker keeps its own
   * copy, so an unchanged corpus is never re-cloned per query (plan 264 #7).
   */
  private postedCorpus: { entities: Entity[]; claims: Claim[]; corpusRevision: number } | null = null
  private corpusRevision = 0

  constructor(customWorker?: Worker) {
    if (customWorker) {
      this.worker = customWorker
      this.initWorkerListeners()
    } else if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./search-worker.ts', import.meta.url), {
          type: 'module',
        })
        this.initWorkerListeners()
      } catch (err) {
        log.error('Failed to initialize search Web Worker, falling back to main-thread search', { error: err })
        this.worker = null
      }
    }
  }

  /** Remove and reject a pending request, detaching its abort listener. */
  private settle(id: string, error: Error): void {
    const pending = this.pendingRequests.get(id)
    if (!pending) return
    this.pendingRequests.delete(id)
    clearTimeout(pending.timer)
    pending.cleanup?.()
    pending.reject(error)
  }

  /** Remove and resolve a pending request successfully. */
  private resolvePending(id: string, results: SearchResult[]): void {
    const pending = this.pendingRequests.get(id)
    if (!pending) return
    this.pendingRequests.delete(id)
    clearTimeout(pending.timer)
    pending.cleanup?.()
    pending.resolve(results)
  }

  /** Attach an abort listener; settles the pending request when the signal fires. */
  private static wireAbort(
    signal: AbortSignal | undefined,
    onAbort: (error: Error) => void,
  ): (() => void) | undefined {
    if (!signal) return undefined
    const handler = () => {
      onAbort(abortError(SEARCH_ABORTED_MESSAGE))
      signal.removeEventListener('abort', handler)
    }
    signal.addEventListener('abort', handler)
    return () => signal.removeEventListener('abort', handler)
  }

  private initWorkerListeners(): void {
    if (!this.worker) return

    this.worker.onmessage = (e: MessageEvent<SearchWorkerResponse>) => {
      const data = e.data
      const pending = this.pendingRequests.get(data.id)
      if (!pending) return
      if (data.corpusRevision !== pending.corpusRevision) {
        this.settle(data.id, new Error('Search corpus changed before the reply arrived'))
        return
      }
      if (data.type === 'SUCCESS') {
        this.resolvePending(data.id, data.results)
      } else if (data.type === 'ERROR') {
        this.settle(data.id, new Error(data.error))
      } else {
        this.resolvePending(data.id, [])
      }
    }

    this.worker.onerror = (e: ErrorEvent) => {
      log.error('Search worker encountered unhandled error', { message: e.message })
      this.postedCorpus = null
      this.corpusRevision += 1
      for (const id of Array.from(this.pendingRequests.keys())) {
        this.settle(id, new Error(`Worker error: ${e.message}`))
      }
    }
  }

  /**
   * Search entities and claims asynchronously.
   * Uses Web Worker if available, otherwise executes synchronously.
   *
   * @param signal - Optional abort signal; when fired, the search is cancelled.
   */
  searchAsync(
    entities: Entity[],
    claims: Claim[],
    query: string,
    limit?: number,
    signal?: AbortSignal,
  ): Promise<SearchResult[]> {
    if (!this.worker) {
      return signal?.aborted ? Promise.reject(abortError(SEARCH_ABORTED_MESSAGE)) : Promise.resolve(search(entities, claims, query, limit))
    }

    const id = generateTransactionId()

    return new Promise<SearchResult[]>((resolve, reject) => {
      const cleanup = SearchWorkerClient.wireAbort(signal, () => this.settle(id, abortError(SEARCH_ABORTED_MESSAGE)))
      // Bound the request so a silent/broken worker can't leave callers (e.g.
      // the chat) waiting forever; the caller falls back to sync search.
      const timer = setTimeout(() => {
        this.settle(id, timeoutError())
      }, SEARCH_WORKER_TIMEOUT_MS)
      this.pendingRequests.set(id, { resolve, reject, cleanup, timer, corpusRevision: this.corpusRevision })
      if (signal?.aborted) {
        this.settle(id, abortError(SEARCH_ABORTED_MESSAGE))
        return
      }
      try {
        const corpusRevision = this.postCorpusIfChanged(entities, claims, id)
        const pending = this.pendingRequests.get(id)
        if (!pending) return
        pending.corpusRevision = corpusRevision
        const request: SearchWorkerRequest = {
          id,
          type: 'SEARCH',
          corpusRevision,
          query,
          limit,
        }
        this.worker?.postMessage(request)
      } catch (err) {
        this.settle(id, err instanceof Error ? err : new Error('Failed to post message to worker'))
      }
    })
  }

  /**
   * Semantic (multilingual embedding) search over entities and claims.
   * Runs in-process on the main thread (see the module doc for why the
   * worker is not used). Resolves with an outcome carrying
   * `source: 'hybrid'` or a lexical fallback with the surfaced reason —
   * rejection only on abort.
   *
   * @param signal - Optional abort signal; the pending search is cancelled
   *   and the promise rejects with `AbortError`.
   * @param filter - Optional predicate narrowing ranked candidates before the
   *   `limit` cut (see `semanticSearch` in vector-store).
   */
  static searchSemantic(
    entities: Entity[],
    claims: Claim[],
    query: string,
    limit?: number,
    signal?: AbortSignal,
    filter?: SemanticDocFilter,
  ): Promise<SemanticSearchOutcome> {
    if (signal?.aborted) return Promise.reject(abortError(SEARCH_ABORTED_MESSAGE))
    return vectorStoreSemanticSearch(entities, claims, query, limit, signal, filter)
  }

  /** Sends the corpus to the worker only when its references changed. */
  private postCorpusIfChanged(entities: Entity[], claims: Claim[], requestId: string): number {
    const posted = this.postedCorpus
    if (posted?.entities === entities && posted.claims === claims) return posted.corpusRevision

    const corpusRevision = ++this.corpusRevision
    for (const [id, pending] of Array.from(this.pendingRequests.entries())) {
      if (id !== requestId && pending.corpusRevision !== corpusRevision) {
        this.settle(id, new Error('Search corpus changed before the reply arrived'))
      }
    }
    const message: SearchWorkerRequest = {
      id: generateTransactionId(),
      type: 'SET_CORPUS',
      corpusRevision,
      entities,
      claims,
    }
    this.worker?.postMessage(message)
    this.postedCorpus = { entities, claims, corpusRevision }
    return corpusRevision
  }

  /** Clear the worker corpus and invalidate every in-flight query. */
  reset(): void {
    const corpusRevision = ++this.corpusRevision
    this.postedCorpus = null
    for (const id of Array.from(this.pendingRequests.keys())) {
      this.settle(id, new Error('Search worker was reset'))
    }
    if (!this.worker) return
    try {
      this.worker.postMessage({ id: generateTransactionId(), type: 'RESET', corpusRevision })
    } catch (err) {
      log.error('Failed to reset search worker, falling back to main-thread search', { error: err })
      this.worker.terminate()
      this.worker = null
    }
  }

  /** Terminate the underlying Web Worker and reject pending requests. */
  terminate(): void {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
    // A recreated worker starts with an empty corpus and must be re-seeded.
    this.postedCorpus = null
    this.corpusRevision += 1
    for (const id of Array.from(this.pendingRequests.keys())) {
      this.settle(id, new Error('Search worker was terminated'))
    }
  }
}

/** Default singleton instance of the search worker client. */
export const defaultSearchWorkerClient = new SearchWorkerClient()

/** Clear the default worker corpus when a workspace is reset or locked. */
export const resetSearchWorker = (): void => {
  defaultSearchWorkerClient.reset()
}

/**
 * Convenient standalone async search helper using the default worker client.
 *
 * @param signal - Optional abort signal; when fired, the search is cancelled.
 */
export const searchAsync = (
  entities: Entity[],
  claims: Claim[],
  query: string,
  limit?: number,
  signal?: AbortSignal,
): Promise<SearchResult[]> => {
  return defaultSearchWorkerClient.searchAsync(entities, claims, query, limit, signal)
}

/**
 * Convenient standalone semantic search helper using the default worker
 * client; mirrors {@link searchAsync} with the semantic outcome contract.
 */
export const searchSemantic = (
  entities: Entity[],
  claims: Claim[],
  query: string,
  limit?: number,
  signal?: AbortSignal,
  filter?: SemanticDocFilter,
): Promise<SemanticSearchOutcome> => {
  return SearchWorkerClient.searchSemantic(entities, claims, query, limit, signal, filter)
}