import { describe, it, expect, vi } from 'vitest'
import { abortError, isAbortError, raceWithAbort, throwIfAborted } from './abort'

/** Never-settling promise used to prove abort races reject. */
const never = (): Promise<never> => new Promise(() => undefined)

describe('abort helpers', () => {
  describe('isAbortError', () => {
    it('matches a DOMException named AbortError regardless of message', () => {
      expect(isAbortError(new DOMException('whatever', 'AbortError'))).toBe(true)
      expect(isAbortError(new DOMException('Search aborted', 'AbortError'))).toBe(true)
    })

    it('rejects timeouts, AppErrors and non-errors', () => {
      expect(isAbortError(new DOMException('timed out', 'TimeoutError'))).toBe(false)
      expect(isAbortError(new Error('AbortError'))).toBe(false)
      expect(isAbortError('AbortError')).toBe(false)
      expect(isAbortError(undefined)).toBe(false)
    })
  })

  describe('abortError / throwIfAborted', () => {
    it('builds a named AbortError with the default message', () => {
      const error = abortError()
      expect(error.name).toBe('AbortError')
      expect(error.message).toBe('The operation was aborted.')
    })

    it('honours a call-site message', () => {
      expect(abortError('Embedding aborted').message).toBe('Embedding aborted')
    })

    it('throws immediately for a pre-aborted signal', () => {
      const controller = new AbortController()
      controller.abort()
      expect(() => throwIfAborted(controller.signal)).toThrow()
      expect(() => throwIfAborted(undefined)).not.toThrow()
    })
  })

  describe('raceWithAbort', () => {
    it('passes the awaitable value through when no signal is supplied', async () => {
      await expect(raceWithAbort(Promise.resolve('value'))).resolves.toBe('value')
    })

    it('rejects for a pre-aborted signal without touching the awaitable', async () => {
      const controller = new AbortController()
      controller.abort()
      const settle = vi.fn()
      await expect(raceWithAbort(never().then(settle), controller.signal)).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(settle).not.toHaveBeenCalled()
    })

    it('rejects with AbortError when the signal fires mid-flight and detaches the listener', async () => {
      const controller = new AbortController()
      const pending = raceWithAbort(never(), controller.signal, 'Semantic search aborted')
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')
      controller.abort()
      await expect(pending).rejects.toMatchObject({
        name: 'AbortError',
        message: 'Semantic search aborted',
      })
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))
    })

    it('still resolves after the signal aborts once the awaitable already settled', async () => {
      const controller = new AbortController()
      await expect(
        raceWithAbort(Promise.resolve('done'), controller.signal),
      ).resolves.toBe('done')
      controller.abort()
    })

    it('ignores late settlement after abort and removes the abort listener', async () => {
      const controller = new AbortController()
      const { promise, resolve } = Promise.withResolvers<string>()
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')
      const raced = raceWithAbort(promise, controller.signal, 'Load aborted')
      const rejection = expect(raced).rejects.toMatchObject({
        name: 'AbortError',
        message: 'Load aborted',
      })

      controller.abort()
      await rejection
      resolve('late value')
      await Promise.resolve()

      await expect(raced).rejects.toMatchObject({ name: 'AbortError' })
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))
    })

    it('preserves normal errors and removes the abort listener', async () => {
      const controller = new AbortController()
      const failure = new Error('model failed')
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')

      await expect(raceWithAbort(Promise.reject(failure), controller.signal)).rejects.toBe(failure)
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))
      controller.abort()
    })

    it('removes the abort listener after normal resolution', async () => {
      const controller = new AbortController()
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')

      await expect(raceWithAbort(Promise.resolve('done'), controller.signal)).resolves.toBe('done')
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))
    })
  })
})
