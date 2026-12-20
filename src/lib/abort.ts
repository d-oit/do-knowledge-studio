/**
 * Shared abort plumbing: one canonical `AbortError` factory, classifier and
 * race helper. This was previously re-implemented with drifted semantics in
 * vector-store, embeddings, search-worker-client, local-adapter,
 * provider-errors and several inline `DOMException` checks (plan 264,
 * finding 13).
 */

/** DOMException name used for signal-driven cancellation. */
export const ABORT_ERROR_NAME = 'AbortError'

/** Message used when a call site does not supply its own abort copy. */
const DEFAULT_ABORT_MESSAGE = 'The operation was aborted.'

/** True for a DOMException produced by an `AbortSignal` abort. */
export const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === ABORT_ERROR_NAME

/** The cancellation error every abort path in the app rejects with. */
export const abortError = (message: string = DEFAULT_ABORT_MESSAGE): Error =>
  new DOMException(message, ABORT_ERROR_NAME)

/** Throws an AbortError when the supplied signal has already fired. */
export const throwIfAborted = (signal?: AbortSignal, message?: string): void => {
  if (signal?.aborted) throw abortError(message)
}

/**
 * Resolves with the awaitable's result unless `signal` fires first, in which
 * case it rejects with AbortError and cleans up its listener. Without a
 * signal it simply awaits the awaitable. The awaitable itself is never
 * cancelled — a rejected race leaves it running (callers that must stop the
 * underlying work wire their own cancellation, e.g. `InterruptableStoppingCriteria`).
 */
export const raceWithAbort = async <T>(
  awaitable: Promise<T>,
  signal?: AbortSignal,
  message?: string,
): Promise<T> => {
  throwIfAborted(signal, message)
  if (!signal) return awaitable
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  const onAbort = (): void => reject(abortError(message))
  signal.addEventListener('abort', onAbort, { once: true })
  awaitable.then(resolve, reject)
  try {
    return await promise
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}
