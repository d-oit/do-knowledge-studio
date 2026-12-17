import { describe, it, expect } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { Overlay } from './overlay'

/** Flush the async open transition so passive effects (focus) settle. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })

const Harness = ({
  open,
  onClose = () => {},
}: {
  open: boolean
  onClose?: () => void
}) => (
  <div>
    <button type="button" onClick={() => {}}>
      Trigger
    </button>
    <Overlay open={open} onClose={onClose} aria-label="Test dialog">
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

  it('does not steal focus when a permanently-closed overlay re-renders', () => {
    const { rerender } = render(<Harness open={false} />)
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    trigger.focus()
    rerender(<Harness open={false} onClose={() => {}} />)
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
})
