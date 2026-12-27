/**
 * Canonical-storage write-failure banner (Issue #1326).
 *
 * The banner is persistent while saves are failing: it must say that edits are
 * at risk, offer the retry, and offer the way out (export) — without ever
 * claiming the library is safe.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  'storage.writeFailed.title': 'Your library is not being saved',
  'storage.writeFailed.body':
    'The last save to this browser failed. Edits made now are only in this tab and will be lost on reload — retry the save or export a backup first.',
  'storage.writeFailed.reason': (reason: string) => `Reason: ${reason}`,
  'storage.writeFailed.retry': 'Retry saving',
  'storage.writeFailed.retrying': 'Retrying save…',
  'storage.writeFailed.export': 'Export a backup',
  'storage.writeFailed.retrySucceeded': 'Saving works again — your library is stored.',
  'storage.writeFailed.retryFailed': 'The save failed again. Export a backup to keep your edits.',
  'writerLease.readOnlyBanner':
    'Read-only: another tab is editing this encrypted workspace. Your edits here are not being saved.',
  'writerLease.degradedBanner':
    'Warning: this browser cannot coordinate tabs. Avoid editing this encrypted workspace in multiple tabs — changes may be lost.',
} as const

/** Typed `translate` helper bound to the storage-status message scope. */
export const translate = makeT(messages)
