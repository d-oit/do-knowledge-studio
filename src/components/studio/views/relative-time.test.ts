import { describe, it, expect, vi, afterEach } from 'vitest'

const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()

afterEach(() => {
  vi.doUnmock('@/lib/i18n/locale')
  vi.resetModules()
})

describe('formatRelativeTime', () => {
  it('formats relative time in the runtime display locale (plan 264 #21)', async () => {
    vi.resetModules()
    vi.doMock('@/lib/i18n/locale', () => ({ DISPLAY_LOCALE: 'de-DE' }))
    const { formatRelativeTime } = await import('./relative-time')
    expect(formatRelativeTime(hoursAgo(3))).toBe('vor 3 Stunden')
  })

  it('keeps English relative time when the display locale is en-US', async () => {
    vi.resetModules()
    vi.doMock('@/lib/i18n/locale', () => ({ DISPLAY_LOCALE: 'en-US' }))
    const { formatRelativeTime } = await import('./relative-time')
    expect(formatRelativeTime(hoursAgo(3))).toBe('3 hours ago')
  })
})
