/**
 * Voice capture i18n messages (plan 264 #21).
 *
 * User-facing strings for `voice-capture.tsx`: the recording toggle, the
 * editable intent fields, and the confirm/dismiss actions.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Accessible label when idle. */
  'voice-capture.start': 'Start voice capture',
  /** Accessible label while recording. */
  'voice-capture.recording': 'Recording...',
  /** Placeholder of the editable entity name input. */
  'voice-capture.namePlaceholder': 'Entity name',
  /** Placeholder of the editable description textarea. */
  'voice-capture.descriptionPlaceholder': 'Description (optional)',
  /** Button that saves the parsed intent as an entity. */
  'voice-capture.confirm': 'Confirm',
  /** Button that discards the parsed intent. */
  'voice-capture.dismiss': 'Dismiss',
  /** Toast after saving; entity type and name are interpolated. */
  'voice-capture.created': (type: string, name: string) => `Created ${type}: ${name}`,
} as const

/** Typed `translate` helper bound to the voice-capture message scope. */
export const translate = makeT(messages)
