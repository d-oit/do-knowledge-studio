/**
 * Quick capture i18n messages (plan 264 #21).
 *
 * User-facing strings for the share-target / bookmarklet confirmation screen
 * in `quick-capture-panel.tsx`.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Accessible name of the capture dialog and fallback title. */
  'quickCapture.title': 'Quick capture',
  /** Fallback entity name when the share payload has no title. */
  'quickCapture.sharedTitle': 'Shared capture',
  /** Warning that shared content is only previewed until confirmed. */
  'quickCapture.untrustedNote':
    'Shared content is untrusted and previewed only — nothing is saved until you confirm.',
  /** Primary action that saves the capture as an Inbox note. */
  'quickCapture.save': 'Save to Inbox',
  /** Action that closes the capture without writing. */
  'quickCapture.discard': 'Discard',
} as const

/** Typed `translate` helper bound to the quick-capture message scope. */
export const translate = makeT(messages)
