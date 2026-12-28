import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act, screen } from '@testing-library/react'
import { ServiceWorkerRegistration } from './service-worker-registration'

/** Handle returned by every stubbed `update()` call. */
const RESOLVED_UPDATE = Promise.resolve(undefined)

/** A mock ServiceWorker (installing/waiting) with mutable state and replayable events. */
interface MockWorker {
  state: string
  postMessage: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
  /** Replay a `statechange` to every registered handler (after mutating `state`). */
  emitStatechange: () => void
}

const makeWorker = (initialState: string): MockWorker => {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  return {
    state: initialState,
    postMessage: vi.fn(),
    addEventListener: vi.fn((type: string, handler: (event: Event) => void) => {
      const set = listeners.get(type) ?? new Set()
      set.add(handler)
      listeners.set(type, set)
    }),
    removeEventListener: vi.fn((type: string, handler: (event: Event) => void) => {
      listeners.get(type)?.delete(handler)
    }),
    emitStatechange: () => {
      for (const handler of listeners.get('statechange') ?? []) {
        handler(new Event('statechange'))
      }
    },
  }
}

/** Records every registration/update call for assertions. */
interface ServiceWorkerStub {
  register: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  listeners: Map<string, Set<(event: Event) => void>>
  ready: Promise<unknown>
  registration: {
    update: ReturnType<typeof vi.fn>
    installing: unknown
    waiting: unknown
    addEventListener: ReturnType<typeof vi.fn>
    removeEventListener: ReturnType<typeof vi.fn>
  }
  /** Emit a registration-level event (e.g. 'updatefound'). */
  emit: (type: string) => void
  /** Emit a navigator.serviceWorker-level event (e.g. 'controllerchange'). */
  emitSw: (type: string) => void
}

/** Installs a controllable `navigator.serviceWorker` on the jsdom window. */
const installServiceWorker = (
  options: {
    updateRejects?: boolean
    /** Some browsers resolve `register()` with undefined when blocked. */
    resolveUndefined?: boolean
    /** Supplies a worker mid-install so the update lifecycle can be driven. */
    installing?: unknown
    /** Supplies an already-waiting worker (an update ready to activate). */
    waiting?: unknown
    /** Whether a previous worker is already controlling the page. */
    controlled?: boolean
  } = {},
): ServiceWorkerStub => {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  const swListeners = new Map<string, Set<(event: Event) => void>>()
  const update = vi.fn(() =>
    options.updateRejects
      ? Promise.reject(new Error('update failed'))
      : RESOLVED_UPDATE,
  )
  const registration = {
    update,
    installing: options.installing ?? null,
    waiting: options.waiting ?? null,
    addEventListener: vi.fn((type: string, handler: (event: Event) => void) => {
      const set = listeners.get(type) ?? new Set()
      set.add(handler)
      listeners.set(type, set)
    }),
    removeEventListener: vi.fn((type: string, handler: (event: Event) => void) => {
      listeners.get(type)?.delete(handler)
    }),
  }
  const ready = Promise.resolve(options.resolveUndefined ? undefined : registration)
  const register = vi.fn(() =>
    Promise.resolve(options.resolveUndefined ? undefined : registration),
  )

  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register,
      ready,
      controller: options.controlled ? {} : null,
      addEventListener: vi.fn((type: string, handler: (event: Event) => void) => {
        const set = swListeners.get(type) ?? new Set()
        set.add(handler)
        swListeners.set(type, set)
      }),
      removeEventListener: vi.fn((type: string, handler: (event: Event) => void) => {
        swListeners.get(type)?.delete(handler)
      }),
    },
  })

  return {
    register,
    update,
    listeners,
    ready,
    registration,
    emit: (type: string) => {
      for (const handler of listeners.get(type) ?? []) {
        handler(new Event(type))
      }
    },
    emitSw: (type: string) => {
      for (const handler of swListeners.get(type) ?? []) {
        handler(new Event(type))
      }
    },
  }
}

/**
 * Runs `fn` with `window.location.reload` replaced by a mock, then restores the
 * real location. jsdom's Location is [LegacyUnforgeable], so `reload` cannot be
 * spied on directly; the mock is applied only for the duration of `fn` (during
 * which nothing renders or reads other location properties) and then removed.
 */
const withMockedReload = async (
  fn: (reload: ReturnType<typeof vi.fn>) => void | Promise<void>,
): Promise<void> => {
  const reload = vi.fn()
  const original = window.location
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { reload },
  })
  try {
    await fn(reload)
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: original })
  }
}

/** Removes the `serviceWorker` property so the next test starts clean. */
const removeServiceWorker = () => {
  // @ts-expect-error -- deleting an injected test global is intentional here.
  delete window.navigator.serviceWorker
}

/** Drives a `visibilitychange` to the given state. */
const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('ServiceWorkerRegistration', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    cleanup()
    removeServiceWorker()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('registers with a root scope and no HTTP-cache indirection', async () => {
    const sw = installServiceWorker()
    render(<ServiceWorkerRegistration />)

    await waitFor(() => {
      expect(sw.register).toHaveBeenCalledWith('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
    })
  })

  it('renders nothing while no update is pending', () => {
    installServiceWorker()
    const { container } = render(<ServiceWorkerRegistration />)
    expect(container.innerHTML).toBe('')
  })

  it('does nothing when the browser has no service worker support', () => {
    removeServiceWorker()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => { render(<ServiceWorkerRegistration />) }).not.toThrow()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('does not register when the browser has no service worker support', () => {
    const { register } = installServiceWorker()
    removeServiceWorker()
    render(<ServiceWorkerRegistration />)
    expect(register).not.toHaveBeenCalled()
  })

  it('treats a blocked registration (resolved undefined) as a no-op', async () => {
    const sw = installServiceWorker({ resolveUndefined: true })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<ServiceWorkerRegistration />)

    await act(async () => {
      await sw.register.mock.results[0]?.value
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })

    expect(sw.update).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('checks for a new worker once the registration resolves', async () => {
    const sw = installServiceWorker()
    render(<ServiceWorkerRegistration />)

    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(1) })
  })

  it('re-checks for updates on a periodic interval', async () => {
    const sw = installServiceWorker()
    render(<ServiceWorkerRegistration />)
    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(1) })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    })
    expect(sw.update).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    })
    expect(sw.update).toHaveBeenCalledTimes(3)
  })

  it('re-checks when the tab becomes visible again', async () => {
    const sw = installServiceWorker()
    render(<ServiceWorkerRegistration />)
    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(1) })

    act(() => { setVisibility('hidden') })
    expect(sw.update).toHaveBeenCalledTimes(1)

    await act(async () => { setVisibility('visible') })
    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(2) })
  })

  it('re-checks when the browser comes back online', async () => {
    const sw = installServiceWorker()
    render(<ServiceWorkerRegistration />)
    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(1) })

    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(2) })
  })

  it('stops the interval and the listeners on unmount', async () => {
    const sw = installServiceWorker()
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const windowRemoveSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(<ServiceWorkerRegistration />)
    await waitFor(() => { expect(sw.update).toHaveBeenCalledTimes(1) })

    unmount()
    expect(removeSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(windowRemoveSpy).toHaveBeenCalledWith('online', expect.any(Function))

    const callsAfterUnmount = sw.update.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000 * 3)
      window.dispatchEvent(new Event('online'))
      setVisibility('visible')
    })
    // Nothing schedules work after teardown.
    expect(sw.update).toHaveBeenCalledTimes(callsAfterUnmount)
  })

  it('logs but does not throw when an update check rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const sw = installServiceWorker({ updateRejects: true })
    render(<ServiceWorkerRegistration />)

    await waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('Service worker update check failed'),
        expect.objectContaining({ error: expect.objectContaining({ message: 'update failed' }) }),
      )
    })
    expect(sw.register).toHaveBeenCalled()
  })

  it('never touches the cache from the page, even when driving the update lifecycle', async () => {
    // Regression guard for plans/158 P0-2, updated for #1457 increment 2. The
    // component used to subscribe to `updatefound` and, on the new worker
    // reaching `installed`, deleted every `dks-*` cache — taking the offline
    // shell with it on every deploy. Increment 2 DOES subscribe to
    // `updatefound`/`statechange`, but only to DETECT a waiting update and
    // postMessage SKIP_WAITING; cache lifecycle still belongs solely to sw.js's
    // `activate` handler. Replay the full transition and assert no cache API is
    // touched.
    const cacheStorage = {
      keys: vi.fn(() => Promise.resolve(['dks-static-1', 'dks-model-v1'])),
      delete: vi.fn(() => Promise.resolve(true)),
      open: vi.fn(),
      match: vi.fn(),
    }
    vi.stubGlobal('caches', cacheStorage)

    // A worker is mid-install and a previous one is already controlling —
    // exactly the conditions under which the old code purged the cache.
    const installing = makeWorker('installing')
    const waiting = makeWorker('installed')
    const sw = installServiceWorker({ installing, waiting, controlled: true })

    render(<ServiceWorkerRegistration />)
    await waitFor(() => { expect(sw.update).toHaveBeenCalled() })

    // Drive the update-detection path: updatefound -> statechange(installed).
    await act(async () => {
      sw.emit('updatefound')
      installing.state = 'installed'
      installing.emitStatechange()
    })

    // The page detected the update (its job) but must not touch the cache.
    expect(cacheStorage.keys).not.toHaveBeenCalled()
    expect(cacheStorage.delete).not.toHaveBeenCalled()
    expect(cacheStorage.open).not.toHaveBeenCalled()
    expect(cacheStorage.match).not.toHaveBeenCalled()
  })

  it('logs but does not throw when registration itself fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const register = vi.fn(() => Promise.reject(new Error('no scope')))
    const registration = { update: vi.fn(), installing: null, addEventListener: vi.fn() }
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register,
        ready: Promise.resolve(registration),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })

    render(<ServiceWorkerRegistration />)

    await waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('Service worker registration failed'),
        expect.objectContaining({ error: expect.objectContaining({ message: 'no scope' }) }),
      )
    })
  })

  describe('user-controlled update flow (#1457 increment 2)', () => {
    const UPDATE_BUTTON = /reload to update/i

    it('shows the update notice when a waiting worker is already present on mount', async () => {
      const waiting = makeWorker('installed')
      const sw = installServiceWorker({ waiting, controlled: true })
      render(<ServiceWorkerRegistration />)

      await waitFor(() => {
        expect(screen.getByRole('button', { name: UPDATE_BUTTON })).toBeInTheDocument()
      })
      expect(sw.register).toHaveBeenCalled()
    })

    it('detects an update via updatefound -> installed and shows the notice', async () => {
      // Only `installing` (no `waiting`) so the on-mount waiting check does not
      // fire first — this isolates the updatefound -> installed detection path.
      const installing = makeWorker('installing')
      const sw = installServiceWorker({ installing, controlled: true })
      render(<ServiceWorkerRegistration />)
      await waitFor(() => { expect(sw.update).toHaveBeenCalled() })
      expect(screen.queryByRole('button', { name: UPDATE_BUTTON })).not.toBeInTheDocument()

      await act(async () => {
        sw.emit('updatefound')
        installing.state = 'installed'
        installing.emitStatechange()
      })

      await waitFor(() => {
        expect(screen.getByRole('button', { name: UPDATE_BUTTON })).toBeInTheDocument()
      })
    })

    it('does not show the notice on a first install (no existing controller)', async () => {
      const installing = makeWorker('installing')
      const sw = installServiceWorker({ installing, controlled: false })
      render(<ServiceWorkerRegistration />)
      await waitFor(() => { expect(sw.update).toHaveBeenCalled() })

      await act(async () => {
        sw.emit('updatefound')
        installing.state = 'installed'
        installing.emitStatechange()
      })

      // No controller means first install, not an update — no notice.
      expect(screen.queryByRole('button', { name: UPDATE_BUTTON })).not.toBeInTheDocument()
    })

    it('posts SKIP_WAITING to the waiting worker when the user triggers the update', async () => {
      const waiting = makeWorker('installed')
      installServiceWorker({ waiting, controlled: true })
      render(<ServiceWorkerRegistration />)
      const button = await screen.findByRole('button', { name: UPDATE_BUTTON })

      await act(async () => { button.click() })

      expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    })

    it('reloads exactly once on controllerchange after an update (no loop)', async () => {
      const waiting = makeWorker('installed')
      const sw = installServiceWorker({ waiting, controlled: true })
      render(<ServiceWorkerRegistration />)
      await screen.findByRole('button', { name: UPDATE_BUTTON })

      await withMockedReload(async (reload) => {
        await act(async () => { sw.emitSw('controllerchange') })
        expect(reload).toHaveBeenCalledOnce()

        // Loop guard: a second controllerchange must not reload again.
        await act(async () => { sw.emitSw('controllerchange') })
        expect(reload).toHaveBeenCalledOnce()
      })
    })

    it('does not reload on controllerchange when no update is pending (first install)', async () => {
      const sw = installServiceWorker({ controlled: false })
      render(<ServiceWorkerRegistration />)
      await waitFor(() => { expect(sw.register).toHaveBeenCalled() })

      await withMockedReload(async (reload) => {
        await act(async () => { sw.emitSw('controllerchange') })
        expect(reload).not.toHaveBeenCalled()
      })
    })

    it('removes the update listeners on unmount', async () => {
      const installing = makeWorker('installing')
      const waiting = makeWorker('installed')
      const sw = installServiceWorker({ installing, waiting, controlled: true })
      const { unmount } = render(<ServiceWorkerRegistration />)
      await waitFor(() => { expect(sw.update).toHaveBeenCalled() })
      // Detect the update so updatePendingRef is set (reload would fire if the
      // controllerchange listener were still attached after unmount).
      await act(async () => {
        sw.emit('updatefound')
        installing.state = 'installed'
        installing.emitStatechange()
      })
      await screen.findByRole('button', { name: UPDATE_BUTTON })

      unmount()

      await withMockedReload(async (reload) => {
        await act(async () => { sw.emitSw('controllerchange') })
        expect(reload).not.toHaveBeenCalled()
      })
    })
  })
})
