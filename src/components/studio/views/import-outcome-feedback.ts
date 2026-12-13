/**
 * Shared import-outcome feedback (Issue #1333).
 *
 * Both import flows — a staged JSON import and a verified `.dksb` restore —
 * commit a corpus replacement that may or may not keep a recovery copy. This
 * module is the one place that decides between success, applied-but-no-backup,
 * and failure, so neither surface can drift back to a green-only success when
 * no safety copy exists. The copy lives in the export and backup message
 * scopes; this module only picks and announces it.
 */
import { toast } from 'sonner'
import type { ImportOutcome } from '@/lib/studio/store-types'
import type { RecoveryPersistFailure } from '@/lib/studio/recovery-helpers'
import { translate as announceT } from '@/lib/i18n/messages/announce'
import { translate as exportT } from '@/lib/i18n/messages/export'
import { translate as backupT } from '@/lib/i18n/messages/backup'

/** Which import surface is reporting: staged JSON import or .dksb restore. */
export type ImportFeedbackFlow = 'import' | 'backupRestore'

/** Refused-recovery-copy copy per reason, shared by both flows. */
const noBackupCopy = (reason: RecoveryPersistFailure): string => {
  // Exhaustive typed switch, not a Record lookup: a constant-record index is a
  // static-analysis injection sink, and the compiler checks the cases.
  switch (reason) {
    case 'too-large':
      return exportT('export.import.noBackupTooLarge')
    case 'unserializable':
      return exportT('export.import.noBackupUnserializable')
    case 'storage-unavailable':
      return exportT('export.import.noBackupStorageUnavailable')
    case 'encrypted':
      return exportT('export.import.noBackupEncrypted')
  }
}

/** Inputs for one import outcome announcement. */
export interface ImportOutcomeFeedbackInput {
  flow: ImportFeedbackFlow
  outcome: ImportOutcome
  entityCount: number
  claimCount: number
  /** Pre-built success summary (staged imports show the export summary). */
  successSummary?: string
  /** Live-region announcer from {@link useAnnouncer}. */
  announce: (message: string) => void
}

/** Pluralizes a count the way the announcement scope expects. */
const plural = (count: number, singular: string, pluralNoun: string): string =>
  count === 1 ? singular : pluralNoun

/**
 * Announces one import outcome: success, applied-without-backup, or failure.
 *
 * The three outcomes are deliberately distinct. `backupPersisted === false`
 * means there is no way back to the corpus that was replaced, so the same green
 * toast as a clean swap would be a false claim about the user's safety net.
 */
export const announceImportOutcome = ({
  flow,
  outcome,
  entityCount,
  claimCount,
  successSummary,
  announce,
}: ImportOutcomeFeedbackInput): void => {
  const entities = String(entityCount)
  const claims = String(claimCount)

  if (!outcome.success) {
    // The failed path is the one that must never be silent: the library
    // looked replaced for a moment before rolling back.
    announce(
      flow === 'import'
        ? announceT('announce.importFailed')
        : backupT('backup.announceApplyFailed'),
    )
    toast.error(
      flow === 'import' ? exportT('export.import.failedTitle') : backupT('backup.applyFailed'),
      { description: outcome.error },
    )
    return
  }

  if (outcome.backupPersisted) {
    if (flow === 'import') {
      // An import silently replaces the entire library, so the count is the
      // only way a screen reader user can confirm the scale of the change.
      announce(
        announceT(
          'announce.importSucceeded',
          entities,
          plural(entityCount, 'entity', 'entities'),
          claims,
          plural(claimCount, 'claim', 'claims'),
        ),
      )
      toast.success(exportT('export.import.successTitle'), {
        description: exportT('export.import.successBody', successSummary ?? ''),
      })
    } else {
      announce(backupT('backup.announceApplied', entities, claims))
      toast.success(backupT('backup.applied'), {
        description: backupT('backup.appliedBody', entities, claims),
      })
    }
    return
  }

  const reason = outcome.backupFailure ?? 'storage-unavailable'
  if (flow === 'import') {
    announce(
      announceT(
        'announce.importSucceeded',
        entities,
        plural(entityCount, 'entity', 'entities'),
        claims,
        plural(claimCount, 'claim', 'claims'),
      ),
    )
    toast.warning(exportT('export.import.noBackupTitle'), { description: noBackupCopy(reason) })
  } else {
    announce(backupT('backup.announceAppliedNoBackup', entities, claims))
    toast.warning(backupT('backup.appliedNoBackupTitle'), { description: noBackupCopy(reason) })
  }
}
