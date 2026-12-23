/**
 * Single display-locale policy (plan 264 #21).
 *
 * Every `Intl` formatter in the app reads its locale from here instead of
 * pinning `'en-US'` inline. The runtime's own language wins (the browser's
 * `navigator.language`); server rendering and non-browser runtimes fall back
 * to `en-US` because they expose no language preference.
 */

/** Locale used when the runtime exposes no language (SSR, workers, tests). */
export const FALLBACK_DISPLAY_LOCALE = 'en-US'

/**
 * Resolves a BCP 47 tag to the locale to use for display formatting.
 * Unknown or malformed tags fall back rather than throwing from `Intl`.
 */
export const resolveDisplayLocale = (language?: string): string => {
  const candidate =
    language ?? (typeof navigator !== 'undefined' ? navigator.language : undefined)
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    return FALLBACK_DISPLAY_LOCALE
  }
  try {
    if (Intl.DateTimeFormat.supportedLocalesOf([candidate]).length > 0) {
      return candidate
    }
  } catch {
    // Malformed tag: RangeError from Intl, use the fallback.
  }
  return FALLBACK_DISPLAY_LOCALE
}

/** The one display locale every formatter in the app uses. */
export const DISPLAY_LOCALE = resolveDisplayLocale()
