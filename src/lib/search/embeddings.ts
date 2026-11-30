/**
 * In-browser multilingual sentence embeddings (N1, Issue #751).
 *
 * Lazy singleton runtime around @huggingface/transformers v4 (transformers.js).
 * The model — Xenova/paraphrase-multilingual-MiniLM-L12-v2 — is the
 * sentence-transformers model used by the official transformers.js semantic
 * search demos; it embeds 13 languages and needs no query/passage prefix
 * ceremony (unlike E5 models). Embeddings are mean-pooled and L2-normalized
 * here at write time so downstream cosine ranking is a plain dot product.
 *
 * CLIENT-ONLY: the package is reached through a dynamic import inside
 * `getEmbedder()`, so no SSR-reachable code statically depends on it and the
 * ~25 MB quantized model downloads only on the first `embedTexts` call.
 *
 * Failure contract: every public call either returns vectors or throws a
 * descriptive `EmbedderError` (or an `AbortError` when the signal fires), so
 * callers can degrade to lexical BM25 search with a surfaced state instead of
 * silently returning keyword results. A failed load resets the cached promise,
 * so the next call retries the download instead of failing forever.
 */

/**
 * Minimal structural view of a transformers.js embedding tensor. The real
 * package type is only reachable through the dynamic import in
 * `loadEmbedder()`; declaring the consumed surface here keeps this module
 * free of any static `@huggingface/transformers` import (SSR-safe, and the
 * acceptance grep for static imports stays clean).
 */
export interface EmbeddingTensor {
  dims: number[]
  tolist(): unknown
}

/**
 * Minimal callable shape of the feature-extraction pipeline this module
 * consumes: batch texts in, mean-pooled tensor out.
 */
export type EmbeddingPipeline = (
  texts: string[],
  options: { pooling: 'mean' },
) => Promise<EmbeddingTensor>

/** Model id exported from a quantized ONNX (transformers.js) conversion. */
export const EMBEDDING_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'

/** 8-bit quantized weights — the transformers.js default for WASM execution. */
export const EMBEDDING_DTYPE = 'q8' as const
/** CPU execution via WASM — no WebGPU required, works in every modern browser. */
export const EMBEDDING_DEVICE = 'wasm' as const

/** Execution backends transformers.js accepts for this app's ONNX weights. */
export type EmbeddingDevice = 'wasm' | 'webgpu' | 'cpu'

/**
 * Device the pipeline is currently configured to use.
 *
 * The browser defaults to `wasm` until the one-time WebGPU probe resolves;
 * Node has no WASM backend and rejects it outright
 * (`Unsupported device: "wasm". Should be one of: cuda, webgpu, cpu`).
 * The model-backed evaluation harness runs in Node, so it selects `cpu`
 * explicitly. Mirrors `setSemanticIndexBudgetForTests` in `vector-store.ts`:
 * an override for tests and tooling, never toggled by application code.
 */
let embeddingDevice: EmbeddingDevice = EMBEDDING_DEVICE

/** Explicit test/tooling override; when set, the WebGPU probe is skipped. */
let testDeviceOverride: EmbeddingDevice | null = null
/** Cached probe outcome: true once `requestAdapter()` resolved this session. */
let webgpuAvailable: boolean | null = null
/** Pinned after any WebGPU failure so the session retries on WASM exactly once. */
let webgpuDisabledForSession = false
/** In-flight probe shared by concurrent loads (once per session). */
let probePromise: Promise<boolean> | null = null

/** Selects the execution backend and drops the loaded pipeline so it reloads. */
export const setEmbeddingDeviceForTests = (device: EmbeddingDevice): void => {
  testDeviceOverride = device
  embeddingDevice = device
  disposeEmbedder()
}

/** Runtime device the pipeline is configured to use (for Settings + fingerprint). */
export const getEmbeddingDevice = (): EmbeddingDevice => embeddingDevice

/** Clears the cached probe, session pin and test override (tests only). */
export const resetEmbeddingProbeForTests = (): void => {
  testDeviceOverride = null
  webgpuAvailable = null
  webgpuDisabledForSession = false
  probePromise = null
  embeddingDevice = EMBEDDING_DEVICE
}

/** Pins the session to WASM after any WebGPU failure (load or inference). */
const pinWasmForSession = (): void => {
  webgpuAvailable = false
  webgpuDisabledForSession = true
  embeddingDevice = 'wasm'
}

/** SSR/Node-safe WebGPU probe: no `navigator` access at import time. */
const probeWebGpuSupport = async (): Promise<boolean> => {
  try {
    const gpu = (
      globalThis as {
        navigator?: { gpu?: { requestAdapter?: () => Promise<unknown> } }
      }
    ).navigator?.gpu
    if (typeof gpu?.requestAdapter !== 'function') return false
    const adapter = await gpu.requestAdapter()
    return adapter !== null && adapter !== undefined
  } catch {
    return false
  }
}

/**
 * Resolves the execution backend, probing WebGPU once per session.
 *
 * A test/tooling override (`cpu` in Node, pinned `wasm`/`webgpu` in unit
 * tests) always wins and skips the probe. Otherwise the first call awaits
 * `navigator.gpu.requestAdapter()` and caches the outcome; later calls reuse
 * it without prompting. Safe to call in Node/SSR: no `navigator` means WASM.
 */
export const resolveEmbeddingDevice = async (): Promise<EmbeddingDevice> => {
  if (testDeviceOverride !== null) {
    embeddingDevice = testDeviceOverride
    return embeddingDevice
  }
  if (embeddingDevice === 'cpu') return embeddingDevice
  if (webgpuDisabledForSession) {
    embeddingDevice = 'wasm'
    return embeddingDevice
  }
  if (webgpuAvailable !== null) {
    embeddingDevice = webgpuAvailable ? 'webgpu' : 'wasm'
    return embeddingDevice
  }
  if (probePromise === null) {
    const probing = probeWebGpuSupport()
    probePromise = probing
    try {
      webgpuAvailable = await probing
    } finally {
      if (probePromise === probing) probePromise = null
    }
  } else {
    webgpuAvailable = await probePromise
  }
  embeddingDevice = webgpuAvailable ? 'webgpu' : 'wasm'
  return embeddingDevice
}

/**
 * Character cap applied to each document before embedding. Bounds tokenizer
 * cost for very long notes while staying at or near the model's native 512
 * token truncation for Latin scripts (a token ≈ 4 chars); CJK headers are
 * what matter most in a knowledge base, so head-truncation is the right shape.
 */
export const EMBED_MAX_CHARS = 512
/** Batch size for embedding many documents in one inference call. */
export const EMBED_BATCH_SIZE = 32

/** Mean pooling across token hidden states (sentence-transformers default). */
export const EMBED_POOLING = 'mean' as const

/** Descriptive error thrown by every public embedding failure path. */
export class EmbedderError extends Error {
  override name = 'EmbedderError'
}

/** Abort error thrown when the caller aborts an embedding request. */
const abortError = (): Error => new DOMException('Embedding aborted', 'AbortError')

const isAbortError = (err: unknown): boolean =>
  err instanceof DOMException && err.name === 'AbortError'

/**
 * Resolves with the awaitable's result unless `signal` fires first, in which
 * case it rejects with AbortError and cleans up its listener. Used to keep
 * long model loads and inference responsive to cancellation.
 */
const raceWithAbort = async <T>(awaitable: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal || signal.aborted) {
    if (signal?.aborted) throw abortError()
    return awaitable
  }
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  const onAbort = (): void => reject(abortError())
  signal.addEventListener('abort', onAbort)
  awaitable.then(
    (value) => resolve(value),
    (err) => reject(err),
  )
  try {
    return await promise
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/** Lifecycle of the lazily-loaded embedding runtime. */
export type EmbedderStatus = 'idle' | 'loading' | 'ready' | 'error'

let embedderPromise: Promise<EmbeddingPipeline> | null = null
let embedderStatus: EmbedderStatus = 'idle'
let embedderFailure: string | null = null
/**
 * Incremented by {@link disposeEmbedder} so an in-flight load from before the
 * dispose can detect that its runtime is obsolete and must not write state
 * (status/failure/singleton) that belongs to a newer load.
 */
let embedderGeneration = 0

/**
 * How long a model load may take before it is treated as failed.
 *
 * The model is a ~25 MB ONNX download plus a WASM runtime. A slow link is
 * legitimate; a load that never settles is not. Without a bound, the
 * singleton caches a promise nobody can settle, and every later query waits
 * on that same pending promise — the UI stays on "Loading semantic model…"
 * with no result and no error.
 *
 * The bound belongs here rather than at the query, because the load is
 * shared: failing it cleanly releases every waiter and lets the next query
 * retry, instead of leaving a pending promise cached for good.
 */
export const EMBEDDER_LOAD_TIMEOUT_MS = 120_000

/**
 * Rejects with a timeout error if `awaitable` has not settled in time.
 *
 * The underlying work is not cancelled — it may still settle later — but the
 * waiter is released, which is what matters: the singleton caches a promise
 * that has already failed, so the next query starts a fresh load.
 */
const withLoadTimeout = async <T>(awaitable: PromiseLike<T>): Promise<T> => {
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  // The timer rejects `promise` even after the caller has stopped awaiting
  // it, so the rejection needs a handler of its own — otherwise a load that
  // times out after its waiter moved on surfaces as an unhandled rejection.
  promise.catch(() => undefined)
  const timer = setTimeout(() => {
    reject(new Error(`Embedding model load exceeded ${EMBEDDER_LOAD_TIMEOUT_MS}ms`))
  }, EMBEDDER_LOAD_TIMEOUT_MS)
  try {
    Promise.resolve(awaitable).then(
      (value) => resolve(value),
      (err) => reject(err),
    )
    return await promise
  } finally {
    clearTimeout(timer)
  }
}

/** Creates one pipeline attempt on the given device. */
const createPipeline = async (device: EmbeddingDevice): Promise<EmbeddingPipeline> => {
  const { pipeline } = await import('@huggingface/transformers')
  return (await withLoadTimeout(
    pipeline('feature-extraction', EMBEDDING_MODEL_ID, {
      dtype: EMBEDDING_DTYPE,
      device,
    }) as Promise<EmbeddingPipeline>,
  )) as EmbeddingPipeline
}

/** Marks the load as failed so the next call retries (generation-guarded). */
const failLoad = (generation: number, err: unknown): void => {
  if (generation === embedderGeneration) {
    embedderStatus = 'error'
    embedderFailure = err instanceof Error ? err.message : String(err)
    // Drop the rejected promise so the next call retries the model download.
    embedderPromise = null
  }
}

/** Loads the transformers.js pipeline; resolves once and caches itself. */
const loadEmbedder = async (generation: number): Promise<EmbeddingPipeline> => {
  embedderStatus = 'loading'
  const preferred = await resolveEmbeddingDevice()
  try {
    const extractor = await createPipeline(preferred)
    if (generation === embedderGeneration) {
      embedderStatus = 'ready'
      embedderFailure = null
    }
    return extractor
  } catch (err) {
    // Any WebGPU creation failure pins WASM for the session and retries
    // exactly once — never a retry storm, never silently stuck on WebGPU.
    if (preferred === 'webgpu') {
      pinWasmForSession()
      try {
        const fallback = await createPipeline('wasm')
        if (generation === embedderGeneration) {
          embedderStatus = 'ready'
          embedderFailure = null
        }
        return fallback
      } catch (fallbackErr) {
        failLoad(generation, fallbackErr)
        throw new EmbedderError(
          `Semantic embedding model failed to load (${EMBEDDING_MODEL_ID}): ${
            fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
          }`,
          { cause: fallbackErr },
        )
      }
    }
    failLoad(generation, err)
    throw new EmbedderError(
      `Semantic embedding model failed to load (${EMBEDDING_MODEL_ID}): ${
        err instanceof Error ? err.message : String(err)
      }`,
      { cause: err },
    )
  }
}

/**
 * Returns the cached embedding pipeline, loading it on first use.
 * Concurrent callers share the same promise (lazy singleton).
 */
export const getEmbedder = (): Promise<EmbeddingPipeline> => {
  if (embedderPromise === null) {
    const loading = loadEmbedder(embedderGeneration)
    // The cached promise is handed to callers that may all abandon it (a
    // superseded query aborts). Attaching a no-op rejection handler keeps a
    // failed load from surfacing as an unhandled rejection; the rejection
    // still reaches every caller that awaits the promise.
    loading.catch(() => undefined)
    embedderPromise = loading
  }
  return embedderPromise
}

/** Current lifecycle state of the embedding runtime. */
export const getEmbedderStatus = (): EmbedderStatus => embedderStatus

/** True once the embedding pipeline has loaded successfully. */
export const isEmbedderReady = (): boolean => embedderStatus === 'ready'

/** Why the last load attempt failed, or null when never failed/ready. */
export const getEmbedderError = (): string | null => embedderFailure

/** Resets the singleton so the next call reloads the model (tests, retries). */
export const disposeEmbedder = (): void => {
  embedderGeneration += 1
  embedderPromise = null
  embedderStatus = 'idle'
  embedderFailure = null
}

/** Caps a document to EMBED_MAX_CHARS before embedding. */
export const truncateForEmbedding = (text: string): string =>
  text.length > EMBED_MAX_CHARS ? text.slice(0, EMBED_MAX_CHARS) : text

/** L2-normalizes a vector in place-free fashion (returns a new array). */
export const normalizeEmbedding = (vec: number[]): number[] => {
  let sumSquares = 0
  for (const v of vec) sumSquares += v * v
  const norm = Math.sqrt(sumSquares)
  if (norm === 0) return vec.slice()
  const invNorm = 1 / norm
  return vec.map((v) => v * invNorm)
}

/** Returns a detached, JSON-safe copy of an embedding for persistence. */
export const serializeEmbedding = (vec: number[]): number[] => vec.slice()

/** Validates the pipeline output shape and flattens it to plain rows. */
const toRows = (output: EmbeddingTensor): number[][] => {
  const dims = output.dims
  if (!dims || dims.length !== 2) {
    throw new EmbedderError(
      `Unexpected embedding output shape: ${dims ? `[${dims.join(', ')}]` : 'unknown'}`,
    )
  }
  return output.tolist() as number[][]
}

/** Runs the extractor over prepared texts, mapping failures to EmbedderError. */
const runInference = async (
  extractor: EmbeddingPipeline,
  prepared: string[],
  signal?: AbortSignal,
): Promise<EmbeddingTensor> => {
  try {
    return await raceWithAbort(extractor(prepared, { pooling: EMBED_POOLING }), signal)
  } catch (err) {
    if (isAbortError(err)) throw err
    throw new EmbedderError('Semantic embedding inference failed', { cause: err })
  }
}

/**
 * Embeds texts into L2-normalized vectors. Batch input is truncated per
 * document and mean-pooled. Aborting the signal rejects with `AbortError`.
 *
 * WebGPU adapter loss mid-session (inference throws after a WebGPU load)
 * pins WASM for the session, disposes the dead pipeline and retries exactly
 * once — the next call then rides the WASM singleton instead of retrying
 * WebGPU forever.
 *
 * @throws {EmbedderError} when the model cannot load or inference fails.
 * @throws {DOMException} `AbortError` when `signal` fires before completion.
 */
export const embedTexts = async (
  texts: string[],
  signal?: AbortSignal,
): Promise<number[][]> => {
  if (signal?.aborted) throw abortError()
  if (texts.length === 0) return []

  // A model download can take a long time; an abort signal must settle the
  // request instead of waiting for getEmbedder() to finish. Racing the
  // pending load with the signal keeps the cancellation path responsive.
  //
  // The load itself is shared and must stay shared: dropping the cached
  // promise on abort would start a second download for every keystroke.
  // A load that never settles is bounded by EMBEDDER_LOAD_TIMEOUT_MS inside
  // loadEmbedder, which fails it cleanly and releases every waiter.
  const extractor = await raceWithAbort(getEmbedder(), signal)
  const prepared = texts.map((text) => truncateForEmbedding(text).trim())
  if (signal?.aborted) throw abortError()

  try {
    const output = await runInference(extractor, prepared, signal)
    if (signal?.aborted) throw abortError()
    return toRows(output).map(normalizeEmbedding)
  } catch (err) {
    if (isAbortError(err)) throw err
    if (getEmbeddingDevice() !== 'webgpu') throw err
    pinWasmForSession()
    disposeEmbedder()
    const fallbackExtractor = await raceWithAbort(getEmbedder(), signal)
    if (signal?.aborted) throw abortError()
    const output = await runInference(fallbackExtractor, prepared, signal)
    if (signal?.aborted) throw abortError()
    return toRows(output).map(normalizeEmbedding)
  }
}