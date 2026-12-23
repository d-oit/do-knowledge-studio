import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'

const quickCaptureSentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/quick-capture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/quick-capture')>()
  const overrides: Record<string, string> = {
    'quickCapture.title': 'CATALOG QUICK CAPTURE',
    'quickCapture.sharedTitle': 'CATALOG SHARED CAPTURE',
    'quickCapture.untrustedNote': 'CATALOG UNTRUSTED NOTE',
    'quickCapture.save': 'CATALOG SAVE',
    'quickCapture.discard': 'CATALOG DISCARD',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (quickCaptureSentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined) ?? actual.translate(key as never, ...args),
  }
})

const harness = vi.hoisted(() => ({
  state: { commitEntity: vi.fn() },
  hydrated: false,
  hydrationListeners: new Set<() => void>(),
  refusalListeners: new Set<() => void>(),
  refusal: null as { reason: string; raw: string | null; preserved: boolean } | null,
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: Object.assign(
    (selector: (s: typeof harness.state) => unknown) => selector(harness.state),
    {
      persist: {
        hasHydrated: () => harness.hydrated,
        onFinishHydration: (listener: () => void) => {
          harness.hydrationListeners.add(listener)
          return () => {
            harness.hydrationListeners.delete(listener)
          }
        },
      },
    },
  ),
}))

vi.mock('@/lib/studio/hydration-guard', () => ({
  getHydrationRefusal: () => harness.refusal,
  subscribeToHydrationRefusal: (listener: () => void) => {
    harness.refusalListeners.add(listener)
    return () => {
      harness.refusalListeners.delete(listener)
    }
  },
}))

vi.mock('sonner', () => ({ toast: harness.toast }))

import { QuickCaptureGate, QuickCapturePanel } from './quick-capture-panel'

/** Launch URL with all three share fields populated. */
const SHARE_SEARCH =
  '?share=1&title=Shared%20page&text=Selected%20passage&url=https%3A%2F%2Fexample.com%2Fa'

const setUrl = (search: string): void => {
  window.history.replaceState(null, '', `/${search}`)
}

/** Marks the store hydrated and fires the persisted-hydration listeners. */
const finishHydration = async (): Promise<void> => {
  harness.hydrated = true
  await act(async () => {
    for (const listener of [...harness.hydrationListeners]) listener()
  })
}

const getDialog = (): HTMLElement => screen.getByRole('dialog', { name: /quick capture/i })

describe('QuickCaptureGate', () => {
  beforeEach(() => {
    harness.state.commitEntity.mockReset()
    harness.toast.success.mockClear()
    harness.hydrated = false
    harness.hydrationListeners.clear()
    harness.refusalListeners.clear()
    harness.refusal = null
    setUrl('')
    // jsdom's crypto may lack randomUUID; the panel generates the note id.
    vi.stubGlobal('crypto', { randomUUID: () => 'capture-uuid' })
  })

  it('shows the capture screen once the store has hydrated', async () => {
    setUrl(SHARE_SEARCH)
    render(<QuickCaptureGate />)

    // Hydration is async: the panel must not render before the persisted
    // envelope has merged, or a save would be clobbered by it.
    expect(screen.queryByRole('dialog', { name: /quick capture/i })).toBeNull()

    await finishHydration()

    const dialog = getDialog()
    expect(within(dialog).getByRole('heading', { name: 'Quick capture' })).toBeDefined()
    expect(within(dialog).getByText('Shared page')).toBeDefined()
    // Body text and URL render joined inside the single body blockquote.
    expect(within(dialog).getByText(/Selected passage/)).toBeDefined()
    expect(within(dialog).getByText(/example\.com\/a/)).toBeDefined()
  })

  it('renders nothing without the share flag', async () => {
    render(<QuickCaptureGate />)
    await finishHydration()

    expect(screen.queryByRole('dialog', { name: /quick capture/i })).toBeNull()
  })

  it('closes without clearing params when a refusal lands after it opened', async () => {
    setUrl(SHARE_SEARCH)
    render(<QuickCaptureGate />)
    await finishHydration()
    expect(getDialog()).toBeDefined()

    await act(async () => {
      harness.refusal = { reason: 'storage unreadable', raw: null, preserved: false }
      for (const listener of [...harness.refusalListeners]) listener()
    })

    expect(screen.queryByRole('dialog', { name: /quick capture/i })).toBeNull()
    // Params survive so a reload that hydrates cleanly re-offers the capture.
    expect(window.location.search).toBe(SHARE_SEARCH)
  })

  it('renders nothing while a hydration refusal blocks writes', async () => {
    harness.refusal = { reason: 'no safe migration', raw: null, preserved: true }
    setUrl(SHARE_SEARCH)
    render(<QuickCaptureGate />)
    await finishHydration()

    expect(screen.queryByRole('dialog', { name: /quick capture/i })).toBeNull()
  })

  it('Save commits an Inbox note and clears the query params', async () => {
    setUrl(SHARE_SEARCH)
    render(<QuickCaptureGate />)
    await finishHydration()

    fireEvent.click(screen.getByRole('button', { name: /save to inbox/i }))

    expect(harness.state.commitEntity).toHaveBeenCalledTimes(1)
    expect(harness.state.commitEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Shared page',
        type: 'note',
        description: '',
        content: 'Selected passage\n\nhttps://example.com/a',
        tags: ['inbox'],
        sourceUrl: 'https://example.com/a',
      }),
    )
    expect(harness.toast.success).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: /quick capture/i })).toBeNull()
    expect(window.location.search).toBe('')
  })

  it('Discard clears the query params without writing', async () => {
    setUrl(SHARE_SEARCH)
    render(<QuickCaptureGate />)
    await finishHydration()

    fireEvent.click(screen.getByRole('button', { name: /discard/i }))

    expect(harness.state.commitEntity).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: /quick capture/i })).toBeNull()
    expect(window.location.search).toBe('')
  })
})

describe('QuickCapturePanel', () => {
  beforeEach(() => {
    harness.state.commitEntity.mockReset()
    harness.toast.success.mockClear()
    setUrl('')
    vi.stubGlobal('crypto', { randomUUID: () => 'capture-uuid' })
  })

  const PAYLOAD = {
    title: 'Shared page',
    text: 'Selected passage',
    url: 'https://example.com/a',
  }

  it('Escape discards through the Overlay and calls onDone', () => {
    const onDone = vi.fn()
    render(<QuickCapturePanel payload={PAYLOAD} onDone={onDone} />)

    fireEvent.keyDown(getDialog(), { key: 'Escape' })

    expect(onDone).toHaveBeenCalledTimes(1)
    expect(harness.state.commitEntity).not.toHaveBeenCalled()
  })

  it('reads capture copy from the quick-capture catalog (plan 264 #21)', () => {
    quickCaptureSentinels.active = true
    try {
      render(<QuickCapturePanel payload={{ title: '', text: 'Selected', url: '' }} onDone={vi.fn()} />)
      const dialog = screen.getByRole('dialog', { name: 'CATALOG QUICK CAPTURE' })
      expect(within(dialog).getByRole('heading', { name: 'CATALOG QUICK CAPTURE' })).toBeDefined()
      expect(within(dialog).getByText('CATALOG UNTRUSTED NOTE')).toBeDefined()
      expect(within(dialog).getByText('CATALOG SHARED CAPTURE')).toBeDefined()
      expect(within(dialog).getByRole('button', { name: 'CATALOG SAVE' })).toBeDefined()
      expect(within(dialog).getByRole('button', { name: 'CATALOG DISCARD' })).toBeDefined()
    } finally {
      quickCaptureSentinels.active = false
    }
  })
})
