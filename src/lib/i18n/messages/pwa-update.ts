/**
 * User-controlled service-worker update affordance (#1457, Plan 288 increment 2).
 *
 * Install no longer auto-activates a new worker. When an update is waiting, the
 * registration component shows this notice so the user chooses when to reload
 * into the new version instead of being switched mid-session.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  'pwa.update.available': 'A new version is ready',
  'pwa.update.action': 'Reload to update',
} as const

/** Typed `translate` helper bound to the PWA update message scope. */
export const translate = makeT(messages)
