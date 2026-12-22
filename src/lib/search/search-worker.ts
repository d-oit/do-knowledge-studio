/**
 * Dedicated Web Worker for offloading BM25 indexing and search query execution
 * off the JavaScript main thread (TRIZ Principle #4 Asymmetry & #10 Preliminary Action).
 *
 * Semantic embedding search (N1, Issue #751) intentionally runs on the main
 * thread instead of through this worker: the worker's dynamic
 * `import('@huggingface/transformers')` never resolves under the Turbopack
 * module-worker bundling used by this repo's dev server and production
 * builds, leaving requests pending forever without any network activity.
 * The main-thread import resolves reliably, so `searchSemantic` in
 * `search-worker-client` executes the shared vector store directly.
 */

import type { Entity, Claim } from '@/lib/studio/types'
import { search, resetSearchCache, type SearchResult } from './retrieval'

export type SearchWorkerRequest =
  | {
      id: string
      type: 'SET_CORPUS'
      corpusRevision: number
      entities: Entity[]
      claims: Claim[]
    }
  | {
      id: string
      type: 'SEARCH'
      corpusRevision: number
      query: string
      limit?: number
    }
  | {
      id: string
      type: 'RESET'
      corpusRevision: number
    }

export type SearchWorkerResponse =
  | {
      id: string
      type: 'SUCCESS'
      corpusRevision: number
      results: SearchResult[]
    }
  | {
      id: string
      type: 'CORPUS_SET'
      corpusRevision: number
    }
  | {
      id: string
      type: 'RESET_SUCCESS'
      corpusRevision: number
    }
  | {
      id: string
      type: 'ERROR'
      corpusRevision: number
      error: string
    }

/**
 * Corpus the client last handed this worker. Kept by reference: the
 * retrieval index is reference-cached, so re-sending the same arrays costs
 * nothing while a changed corpus rebuilds only what changed.
 */
let workerCorpus: { entities: Entity[]; claims: Claim[] } = { entities: [], claims: [] }
let workerCorpusRevision = 0

/**
 * Synchronous handler for SET_CORPUS/SEARCH/RESET requests; errors are
 * reported as explicit ERROR replies so the worker never silently drops a
 * request.
 *
 * The corpus travels once per change instead of with every query: shipping it
 * on each SEARCH made the structured clone (and the cache-defeating copy) the
 * dominant cost of a keystroke. Every message carries its corpus revision so
 * a late reply cannot be mistaken for a result from the current corpus.
 */
export const handleWorkerMessage = (
  data: SearchWorkerRequest,
  postReply: (msg: SearchWorkerResponse) => void,
): void => {
  try {
    if (data.corpusRevision < workerCorpusRevision) {
      postReply({
        id: data.id,
        type: 'ERROR',
        corpusRevision: data.corpusRevision,
        error: 'Search corpus revision is stale',
      })
      return
    }

    if (data.type === 'SET_CORPUS') {
      if (data.corpusRevision !== workerCorpusRevision) resetSearchCache()
      workerCorpus = { entities: data.entities, claims: data.claims }
      workerCorpusRevision = data.corpusRevision
      postReply({ id: data.id, type: 'CORPUS_SET', corpusRevision: data.corpusRevision })
      return
    }

    if (data.type === 'RESET') {
      workerCorpus = { entities: [], claims: [] }
      workerCorpusRevision = data.corpusRevision
      resetSearchCache()
      postReply({ id: data.id, type: 'RESET_SUCCESS', corpusRevision: data.corpusRevision })
      return
    }

    if (data.type === 'SEARCH') {
      if (data.corpusRevision !== workerCorpusRevision) {
        postReply({
          id: data.id,
          type: 'ERROR',
          corpusRevision: data.corpusRevision,
          error: 'Search corpus revision is stale',
        })
        return
      }
      const results = search(workerCorpus.entities, workerCorpus.claims, data.query, data.limit)
      postReply({ id: data.id, type: 'SUCCESS', corpusRevision: data.corpusRevision, results })
      return
    }
  } catch (err) {
    postReply({
      id: data.id,
      type: 'ERROR',
      corpusRevision: data.corpusRevision,
      error: err instanceof Error ? err.message : 'Unknown search worker error',
    })
  }
}

/**
 * Whether this module is executing inside a dedicated Web Worker global scope.
 *
 * A dedicated worker global scope has no `document`. The test deliberately
 * avoids `typeof window === 'undefined'`: Turbopack bundles the worker
 * entrypoint as a module chunk and resolves `window` statically, so that
 * comparison is folded to `false` at build time and the whole branch — the
 * `message` listener included — is dropped from the emitted worker chunk. The
 * worker then boots without an error but never handles a message, so every
 * request waits out `SEARCH_WORKER_TIMEOUT_MS` (3s) before the client falls
 * back to the main thread. Measured in a real browser: 3.33s per chat reply
 * before this fix, 0.33s after.
 */
const isDedicatedWorkerScope = (): boolean => {
  if (typeof self === 'undefined') return false
  return !('document' in self)
}

// Attach the listener when this module runs inside a dedicated Web Worker.
if (isDedicatedWorkerScope()) {
  self.addEventListener('message', (e: MessageEvent<SearchWorkerRequest>) => {
    handleWorkerMessage(e.data, (reply) => {
      self.postMessage(reply)
    })
  })
}