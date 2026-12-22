import { describe, it, expect } from 'vitest'
import { DISPLAY_LOCALE, FALLBACK_DISPLAY_LOCALE, resolveDisplayLocale } from './locale'

describe('display locale policy', () => {
  it('uses a supplied BCP 47 language tag', () => {
    expect(resolveDisplayLocale('de-DE')).toBe('de-DE')
    expect(resolveDisplayLocale('en-US')).toBe('en-US')
  })

  it('falls back for empty, missing and malformed tags instead of throwing', () => {
    expect(resolveDisplayLocale('')).toBe(FALLBACK_DISPLAY_LOCALE)
    expect(resolveDisplayLocale('   ')).toBe(FALLBACK_DISPLAY_LOCALE)
    expect(resolveDisplayLocale('not a locale')).toBe(FALLBACK_DISPLAY_LOCALE)
    expect(resolveDisplayLocale('xx-invalid')).toBe(FALLBACK_DISPLAY_LOCALE)
  })

  it('resolves the runtime language by default', () => {
    expect(DISPLAY_LOCALE).toBe(resolveDisplayLocale())
  })
})
