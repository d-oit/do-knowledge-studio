import { describe, it, expect } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { Overlay } from './overlay'

/** Flush the async open transition so passive effects (focus) settle. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })

const Harness = ({
  open,
  onClose = () => {},
  initialFocusRef,
}: {
  open: boolean
  onClose?: () => void
  initialFocusRef?: React.RefObject<HTMLElement | null>
}) => (
  <div>
    <button type="button" onClick={() => {}}>
      Trigger
    </button>
    <Overlay open={open} onClose={onClose} initialFocusRef={initialFocusRef} aria-label="Test dialog">
      <button type="button" onClick={() => {}}>
        Inside
      </button>
    </Overlay>
  </div>
)

/** Renders a closed overlay that later opens, to reproduce the mount order. */
const DelayedHarness = () => {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button type="button" onClick={() => { setTimeout(() => setOpen(true), 0) }}>
        Trigger
      </button>
      <Overlay open={open} onClose={() => setOpen(false)} aria-label="Test dialog">
        <button type="button" onClick={() => setOpen(false)}>
          Inside
        </button>
      </Overlay>
    </div>
  )
}

describe('Overlay focus', () => {
  it('does not steal focus when mounted closed', () => {
    // Focus an existing control first, then mount the closed overlay — the
    // mount-time effect must not yank focus to <body> (finding 5).
    render(<button type="button">Outside</button>)
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    render(<Harness open={false} />)
    expect(document.activeElement).toBe(outside)
  })

  it('does not steal focus when a re-render re-runs the closed effect', () => {
    // A fresh `initialFocusRef` identity per render is an effect dependency,
    // so the closed branch really re-runs — without the hasOpenedRef guard
    // each re-run would call focusBodyFallback() and yank focus to <body>.
    const { rerender } = render(<Harness open={false} initialFocusRef={{ current: null }} />)
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    trigger.focus()
    rerender(<Harness open={false} onClose={() => {}} initialFocusRef={{ current: null }} />)
    rerender(<Harness open={false} initialFocusRef={{ current: null }} />)
    expect(document.activeElement).toBe(trigger)
  })

  it('moves focus into the dialog when opened', async () => {
    render(<DelayedHarness />)
    fireEvent.click(screen.getByRole('button', { name: 'Trigger' }))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Test dialog' })).toBeDefined()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Inside' }))
  })

  it('restores focus to the trigger on close after a real open cycle', async () => {
    render(<DelayedHarness />)
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    // jsdom clicks do not move focus, so activate the trigger the way a real
    // keyboard user would: focused, then opened.
    trigger.focus()
    fireEvent.click(trigger)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Inside' }))
    expect(document.activeElement).toBe(trigger)
  })

  it('restores focus when the overlay unmounts while open (onboarding #1458)', async () => {
    // Onboarding (#1458) appears on page load with no prior focused control, so
    // document.activeElement is <body> when the overlay opens, and the gate
    // REMOVES the overlay from the tree (`return null`) on dismiss instead of
    // transitioning open→false. Focus must still be deliberately returned to
    // <body> (tabindex=-1) so the sequential-focus starting point resets to the
    // top and the next Tab reaches the skip link; otherwise it is stranded
    // inside the removed dialog (skip-nav e2e regression).
    const LoadHarness = () => (
      <Overlay open onClose={() => {}} aria-label="Load dialog">
        <button type="button" onClick={() => {}}>
          Inside
        </button>
      </Overlay>
    )
    const { unmount } = render(<LoadHarness />)
    await settle()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Inside' }))
    unmount()
    await settle()
    // focusBodyFallback marks <body> focusable (tabindex=-1) and focuses it;
    // without an unmount restore the attribute is never set.
    expect(document.body.hasAttribute('tabindex')).toBe(true)
    expect(document.activeElement).toBe(document.body)
    document.body.removeAttribute('tabindex')
  })
})
