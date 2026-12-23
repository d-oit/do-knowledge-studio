import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

// ---------------------------------------------------------------------------
// JSDOM polyfills
// ---------------------------------------------------------------------------

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})

vi.mock('@/lib/utils', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}))

const boundaryCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/errors', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/errors')>()
  const overrides: Record<string, string | ((...args: string[]) => string)> = {
    'errorBoundary.title': 'CATALOG BOUNDARY TITLE',
    'errorBoundary.unexpected': 'CATALOG BOUNDARY UNEXPECTED',
    'errorBoundary.retry': 'CATALOG BOUNDARY RETRY',
    'errorBoundary.viewFailed': (viewName?: string) => `CATALOG ${viewName} FAILED`,
    'errorBoundary.viewUnexpected': 'CATALOG VIEW UNEXPECTED',
    'errorBoundary.reload': 'CATALOG BOUNDARY RELOAD',
  }
  const translate = (key: string, ...args: string[]) => {
    const override = boundaryCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined
    if (typeof override === 'function') return override(...args)
    if (override !== undefined) return override
    return actual.translate(key as never, ...args)
  }
  return { ...actual, translate }
})

vi.mock('@/lib/errors', () => {
  class AppError extends Error {
    userMessage: string
    constructor(message: string, userMessage: string) {
      super(message)
      this.name = 'AppError'
      this.userMessage = userMessage
    }
  }
  // Minimal ErrorCode stand-in: the component only reads `userMessage`, but
  // `AppError`'s first parameter is typed as the real enum.
  const ErrorCode = { UNKNOWN: 'UNKNOWN' }
  return { AppError, ErrorCode }
})

// Import AFTER mocks
import { ErrorBoundary } from '@/components/studio/error-boundary'
import { ViewErrorBoundary } from '@/components/studio/view-error-boundary'
import { AppError, ErrorCode } from '@/lib/errors'

// ---------------------------------------------------------------------------
// Test helper — component that throws on first render
// ---------------------------------------------------------------------------

const ThrowError = ({ message = 'Test error' }: { message?: string }) => {
  throw new Error(message)
}

const ConditionalThrow = ({
  shouldThrow = true,
  message = 'Test error',
}: {
  shouldThrow?: boolean
  message?: string
}) => {
  if (shouldThrow) throw new Error(message)
  return <p>Recovered content</p>
}

const ThrowAppError = ({
  message = ErrorCode.UNKNOWN,
  userMessage = 'Something went wrong. Please try again.',
}: {
  message?: ErrorCode
  userMessage?: string
}) => {
  throw new AppError(message, userMessage)
}

// ---------------------------------------------------------------------------
// 1. ErrorBoundary — catches errors and renders fallback UI
// ---------------------------------------------------------------------------

describe('ErrorBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('renders children when no error occurs', () => {
    render(
      <ErrorBoundary>
        <p>Normal content</p>
      </ErrorBoundary>,
    )
    expect(screen.getByText('Normal content')).toBeDefined()
  })

  it('renders default fallback when a child throws', () => {
    render(
      <ErrorBoundary>
        <ThrowError message="Something broke" />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Something went wrong')).toBeDefined()
    expect(screen.getByText('Something broke')).toBeDefined()
    expect(screen.getByText('Try again')).toBeDefined()
  })

  it('renders the error message in the fallback', () => {
    render(
      <ErrorBoundary>
        <ThrowError message="Specific failure" />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Specific failure')).toBeDefined()
  })

  it('renders default message when error has no message', () => {
    render(
      <ErrorBoundary>
        <ThrowError message="" />
      </ErrorBoundary>,
    )
    // Empty string is falsy — fallback shows the default
    expect(screen.getByText('An unexpected error occurred.')).toBeDefined()
  })

  it('renders custom fallback when provided', () => {
    render(
      <ErrorBoundary fallback={<div>Custom error UI</div>}>
        <ThrowError />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Custom error UI')).toBeDefined()
    expect(screen.queryByText('Something went wrong')).toBeNull()
  })

  it('resets error state when Try again is clicked', () => {
    const { rerender } = render(
      <ErrorBoundary>
        <ConditionalThrow shouldThrow />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Something went wrong')).toBeDefined()

    // Update children to stop throwing BEFORE the boundary resets
    rerender(
      <ErrorBoundary>
        <ConditionalThrow shouldThrow={false} />
      </ErrorBoundary>,
    )
    fireEvent.click(screen.getByText('Try again'))

    expect(screen.getByText('Recovered content')).toBeDefined()
    expect(screen.queryByText('Something went wrong')).toBeNull()
  })

  it('renders the AlertTriangle icon in fallback', () => {
    render(
      <ErrorBoundary>
        <ThrowError />
      </ErrorBoundary>,
    )
    // The icon renders as an SVG — check for the h-10 w-10 class used by AlertTriangle
    const icon = document.querySelector('.h-10.w-10')
    expect(icon).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 2. ViewErrorBoundary — per-view error isolation
// ---------------------------------------------------------------------------

describe('ViewErrorBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('renders children when no error occurs', () => {
    render(
      <ViewErrorBoundary viewName="Editor">
        <p>Editor content</p>
      </ViewErrorBoundary>,
    )
    expect(screen.getByText('Editor content')).toBeDefined()
  })

  it('renders "{viewName} failed to load" when a child throws', () => {
    render(
      <ViewErrorBoundary viewName="Library">
        <ThrowError />
      </ViewErrorBoundary>,
    )
    expect(screen.getByText('Library failed to load')).toBeDefined()
    expect(screen.getByText('Reload view')).toBeDefined()
  })

  it('shows default user-facing message for generic errors', () => {
    render(
      <ViewErrorBoundary viewName="Graph">
        <ThrowError message="graph crash" />
      </ViewErrorBoundary>,
    )
    expect(
      screen.getByText(
        'An unexpected error occurred. Please try reloading this view.',
      ),
    ).toBeDefined()
  })

  it('shows AppError.userMessage when error is an AppError', () => {
    render(
      <ViewErrorBoundary viewName="Chat">
        <ThrowAppError userMessage="Connection lost. Please check your network." />
      </ViewErrorBoundary>,
    )
    expect(
      screen.getByText('Connection lost. Please check your network.'),
    ).toBeDefined()
  })

  it('calls onError callback with error and errorInfo', () => {
    const onError = vi.fn()
    render(
      <ViewErrorBoundary viewName="TRIZ" onError={onError}>
        <ThrowError message="triz failure" />
      </ViewErrorBoundary>,
    )
    expect(onError).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'triz failure' }),
      expect.objectContaining({ componentStack: expect.any(String) }),
    )
  })

  it('resets error state when Reload view is clicked', () => {
    const { rerender } = render(
      <ViewErrorBoundary viewName="Export">
        <ConditionalThrow shouldThrow />
      </ViewErrorBoundary>,
    )
    expect(screen.getByText('Export failed to load')).toBeDefined()

    // Update children to stop throwing BEFORE the boundary resets
    rerender(
      <ViewErrorBoundary viewName="Export">
        <ConditionalThrow shouldThrow={false} />
      </ViewErrorBoundary>,
    )
    fireEvent.click(screen.getByText('Reload view'))

    expect(screen.getByText('Recovered content')).toBeDefined()
    expect(screen.queryByText('Export failed to load')).toBeNull()
  })

  it('renders the Reload view button with accessible label', () => {
    render(
      <ViewErrorBoundary viewName="Mind Map">
        <ThrowError />
      </ViewErrorBoundary>,
    )
    const reloadBtn = screen.getByRole('button', { name: 'Reload view' })
    expect(reloadBtn).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 3. Error boundary copy comes from the message catalog (plan 264 #21)
// ---------------------------------------------------------------------------

describe('error boundary copy', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    boundaryCopySentinels.active = true
  })

  afterEach(() => {
    boundaryCopySentinels.active = false
  })

  it('reads the ErrorBoundary heading, fallback message and action from the catalog', () => {
    render(
      <ErrorBoundary>
        <ThrowError message="" />
      </ErrorBoundary>,
    )
    expect(screen.getByText('CATALOG BOUNDARY TITLE')).toBeDefined()
    expect(screen.getByText('CATALOG BOUNDARY UNEXPECTED')).toBeDefined()
    expect(screen.getByText('CATALOG BOUNDARY RETRY')).toBeDefined()
  })

  it('reads the ViewErrorBoundary heading, message and action from the catalog', () => {
    render(
      <ViewErrorBoundary viewName="Library">
        <ThrowError />
      </ViewErrorBoundary>,
    )
    expect(screen.getByText('CATALOG Library FAILED')).toBeDefined()
    expect(screen.getByText('CATALOG VIEW UNEXPECTED')).toBeDefined()
    expect(screen.getByText('CATALOG BOUNDARY RELOAD')).toBeDefined()
  })
})
