/**
 * Home dashboard i18n messages (#870).
 *
 * User-facing strings for the home view's hero header and its empty state.
 * The existing greeting row and dashboard section headings are not part of
 * this scope yet.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Hero header subtitle of the home dashboard. */
  'home.subtitle': 'Your studio at a glance — recent work, counts, and where to go next.',
  /** Empty state headline shown in the recent-work section. */
  'home.empty.title': 'No entities yet',
  /** Empty state body inviting the first capture. */
  'home.empty.body': 'Create your first one to get started.',
  /** Empty state action that opens a blank entity in the editor. */
  'home.empty.action': 'Create entity',
  /** Section heading for the unfinished-draft list (#1340). */
  'home.drafts.title': 'Unfinished drafts',
  /** Fallback row label for a draft without title or previewable text. */
  'home.drafts.untitled': 'Untitled draft',
  /** Row action that reopens the draft in the editor. */
  'home.drafts.resume': 'Resume',
  /** Row action that opens the discard confirmation. */
  'home.drafts.discard': 'Discard',
  /** Discard confirmation heading. */
  'home.drafts.discard.title': 'Discard this draft?',
  /** Discard confirmation body. */
  'home.drafts.discard.body':
    'The draft will be removed from this device. This cannot be undone.',
  /** Discard confirmation button. */
  'home.drafts.discard.confirm': 'Discard draft',
  /** Stat-card labels on the dashboard (#1343). */
  'home.stats.entities': 'Entities',
  'home.stats.claims': 'Claims',
  'home.stats.verified': 'Verified',
  'home.stats.connections': 'Connections',
  /** Greeting-row quick action that opens or creates today's note. */
  'home.actions.today': "Today's note",
  /** Greeting-row quick action that starts a blank entity. */
  'home.actions.newEntity': 'New entity',
  /** Greeting-row quick action that jumps to the chat view. */
  'home.actions.askLibrary': 'Ask your library',
  /** Heading of the recent-work list. */
  'home.recent.title': 'Recent work',
  /** Link to the full library beside the recent-work heading. */
  'home.recent.viewAll': 'View all',
  /** Heading of the per-type breakdown. */
  'home.typeBreakdown.title': 'By type',
  /** Tip card heading and body; the keyboard shortcut is rendered separately. */
  'home.tip.title': 'Tip',
  'home.tip.body':
    'to jump anywhere, or mark text in the Editor as a Claim to add evidence and verification.',
} as const

/** Typed `translate` helper bound to the home message scope. */
export const translate = makeT(messages)
