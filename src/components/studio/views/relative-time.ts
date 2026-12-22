/**
 * Relative-time formatting shared by Home's recent list and the unfinished
 * draft rows (#1340). Extracted from home-view so both surfaces render the
 * same "3 hours ago" style from one implementation.
 */
import { DISPLAY_LOCALE } from '@/lib/i18n/locale'

const shortDateFormatter = new Intl.DateTimeFormat(DISPLAY_LOCALE, {
  month: 'short',
  day: 'numeric',
})

const relativeTimeFormatter = new Intl.RelativeTimeFormat(DISPLAY_LOCALE, {
  numeric: 'auto',
})

const RELATIVE_DIVISIONS: [number, Intl.RelativeTimeFormatUnit][] = [
  [60, 'second'],
  [60, 'minute'],
  [24, 'hour'],
  [7, 'day'],
  [4.34524, 'week'],
  [12, 'month'],
  [Number.POSITIVE_INFINITY, 'year'],
]

/** Converts an ISO date string into a human-readable relative time (e.g. "3 hours ago"). */
export const formatRelativeTime = (dateStr: string): string => {
  const diffSeconds = Math.round(
    (new Date(dateStr).getTime() - Date.now()) / 1000,
  )
  let duration = diffSeconds
  for (const [amount, unit] of RELATIVE_DIVISIONS) {
    if (Math.abs(duration) < amount) {
      return relativeTimeFormatter.format(Math.round(duration), unit)
    }
    duration /= amount
  }
  return shortDateFormatter.format(new Date(dateStr))
}
