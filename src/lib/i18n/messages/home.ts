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
} as const

/** Typed `translate` helper bound to the home message scope. */
export const translate = makeT(messages)
