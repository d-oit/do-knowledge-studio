import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return new Proxy({}, { get: () => Icon })
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | undefined | false | null)[]) => args.filter(Boolean).join(' '),
}))

const mockImportData = vi.fn()
const mockClearChat = vi.fn()
const mockNavigateToView = vi.fn()

vi.mock('@/lib/studio/store', () => ({
  useStudioStore: (selector: (s: unknown) => unknown) =>
    selector({
      importData: mockImportData,
      clearChat: mockClearChat,
      navigateToView: mockNavigateToView,
    }),
}))

vi.mock('@/lib/studio/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}))

import { OnboardingChoice } from './onboarding-choice'
import { OnboardingTour } from './onboarding-tour'

describe('OnboardingChoice', () => {
  beforeEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('renders all three start choices', () => {
    render(
      <OnboardingChoice
        onChoiceMade={vi.fn()}
        onImportSelected={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /start with sample library/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^start empty$/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /import a backup/i })).toBeTruthy()
  })

  it('renders the privacy glance', () => {
    render(
      <OnboardingChoice
        onChoiceMade={vi.fn()}
        onImportSelected={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(screen.getByText(/privacy at a glance/i)).toBeTruthy()
  })

  it('calls onChoiceMade when Sample is clicked', () => {
    const onChoiceMade = vi.fn()
    render(
      <OnboardingChoice
        onChoiceMade={onChoiceMade}
        onImportSelected={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /start with sample library/i }))
    expect(onChoiceMade).toHaveBeenCalledOnce()
    expect(mockImportData).not.toHaveBeenCalled()
  })

  it('clears data and calls onChoiceMade when Empty is clicked', () => {
    const onChoiceMade = vi.fn()
    render(
      <OnboardingChoice
        onChoiceMade={onChoiceMade}
        onImportSelected={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^start empty$/i }))
    expect(mockImportData).toHaveBeenCalledWith([], [])
    expect(mockClearChat).toHaveBeenCalledOnce()
    expect(onChoiceMade).toHaveBeenCalledOnce()
  })

  it('calls onImportSelected when Import is clicked', () => {
    const onImportSelected = vi.fn()
    render(
      <OnboardingChoice
        onChoiceMade={vi.fn()}
        onImportSelected={onImportSelected}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /import a backup/i }))
    expect(onImportSelected).toHaveBeenCalledOnce()
  })
})

describe('OnboardingTour', () => {
  beforeEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('renders the first tour step', () => {
    render(<OnboardingTour onDone={vi.fn()} />)
    expect(screen.getByText(/1 \/ 5/i)).toBeTruthy()
    expect(screen.getByText(/editor/i)).toBeTruthy()
  })

  it('advances to the next step', () => {
    render(<OnboardingTour onDone={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(screen.getByText(/2 \/ 5/i)).toBeTruthy()
    expect(mockNavigateToView).toHaveBeenCalledWith('library')
  })

  it('goes back to the previous step', () => {
    render(<OnboardingTour onDone={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))
    expect(screen.getByText(/1 \/ 5/i)).toBeTruthy()
  })

  it('disables Back on the first step', () => {
    render(<OnboardingTour onDone={vi.fn()} />)
    const backButton = screen.getByRole('button', { name: /^back$/i })
    expect(backButton).toHaveProperty('disabled', true)
  })

  it('calls onDone when Skip is clicked', () => {
    const onDone = vi.fn()
    render(<OnboardingTour onDone={onDone} />)
    fireEvent.click(screen.getByRole('button', { name: /skip tour/i }))
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('shows Done on the last step and calls onDone', () => {
    const onDone = vi.fn()
    render(<OnboardingTour onDone={onDone} />)
    // Advance to the last step (5/5).
    for (let i = 0; i < 4; i++) {
      fireEvent.click(screen.getByRole('button', { name: /next/i }))
    }
    expect(screen.getByText(/5 \/ 5/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }))
    expect(onDone).toHaveBeenCalledOnce()
  })
})
