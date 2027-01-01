import { makeT } from '@/lib/i18n/t'

/**
 * Timeline view (N2) message scope.
 *
 * Format strings for date bands live here too so locale-sensitive
 * formatting is configured in one place (AGENTS.md: no hardcoded
 * user-facing strings).
 */
const messages = {
  'timeline.nav.label': 'Timeline',
  'timeline.title': 'Timeline',
  'timeline.subtitle': 'Entities and claims grouped by when they were created.',
  'timeline.monthFormat': 'MMMM yyyy',
  'timeline.dayFormat': 'EEEE, MMMM d',
  'timeline.timeFormat': 'h:mm a',
  // `n` arrives as the raw count string; the singular form is selected here
  // because this message layer has no plural-rule support yet.
  'timeline.itemCount': (n: string) => (n === '1' ? '1 item' : `${n} items`),
  /** Live-region announcement; phrased apart from the visible badge to stay unique. */
  'timeline.itemCountAnnouncement': (n: string) =>
    n === '1' ? 'Timeline shows 1 item' : `Timeline shows ${n} items`,
  'timeline.openItem': (label: string) => `Open ${label} in editor`,
  'timeline.claimBadge': 'Claim',
  'timeline.empty.title': 'Nothing here yet',
  'timeline.empty.body': 'Entities and claims you create will appear here, grouped by day.',
  'timeline.empty.action': 'Create an entity',
  /** Zero results caused by the active type filter — names the type (#1339). */
  'timeline.filteredEmpty.title': (label: string) => `No ${label} entries yet`,
  'timeline.filteredEmpty.body': (label: string) =>
    `The ${label} filter is active, but no entries match it. Clear the filter to see every entry again.`,
  'timeline.filteredEmpty.action': 'Clear type filter',
  // Date-source control and the undated group (Plan 299, #1461).
  /** Accessible name of the control that chooses which date places markers. */
  'timeline.dateSource.label': 'Dates from',
  /** Date source: the entry's creation timestamp (the default). */
  'timeline.dateSource.created': 'Created at',
  /** Date source: the entry's last-update timestamp. */
  'timeline.dateSource.updated': 'Updated at',
  /** Screen-reader prefix for a property date source option. */
  'timeline.dateSource.propertyOption': (field: string) => `Field date: ${field}`,
  /** Notice shown when the remembered property date field no longer exists. */
  'timeline.dateSource.fellBack':
    'That date field is no longer available, so entries are placed by creation date.',
  /** Heading of the group holding entries the selected date cannot place. */
  'timeline.undated.title': (count: string) =>
    count === '1' ? 'Without selected date (1)' : `Without selected date (${count})`,
  /** Explains why an entry is in the undated group, and how to place it. */
  'timeline.undated.body':
    'These entries have no usable value for the selected date field. Fill it in, or pick another date source.',
  /** Opens an undated entry in the editor so its date can be filled in. */
  'timeline.undated.open': (label: string) => `Open ${label} to add a date`,
} as const

export const translate = makeT(messages)