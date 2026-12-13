/**
 * Verifiable backup and restore messages (Issue #1040).
 *
 * All user-facing archive copy lives here so future localization does not have
 * to reach into the backup handlers or dialog markup.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  'backup.title': 'Verifiable backup',
  'backup.description':
    'A single portable archive with SHA-256 checksums for every payload file. Restores are previewed and only applied after validation. Covers the knowledge corpus — entities, claims, links, tags, graph and mind-map — not chat history or synthesis proposals.',
  'backup.download': 'Download backup',
  'backup.downloading': 'Building archive…',
  'backup.passphrase': 'Backup passphrase',
  'backup.passphrasePlaceholder': 'Optional — encrypt the whole archive',
  'backup.passphraseHelp':
    'Leave blank for a transparent archive. An encrypted archive cannot be recovered without this passphrase; it is never stored or logged.',
  'backup.restore': 'Restore backup',
  'backup.restoreHint': 'Select a .dksb archive. Integrity and references are checked before anything is written.',
  'backup.verify': 'Preview restore',
  'backup.verifying': 'Verifying archive…',
  'backup.downloaded': 'Backup downloaded',
  'backup.downloadedBody': (files: string) => `${files} checksummed payload file(s) included.`,
  'backup.downloadFailed': 'Backup could not be created',
  'backup.invalid': 'Backup could not be verified',
  'backup.passphraseRequired': 'This archive is encrypted. Enter its passphrase and preview again.',
  'backup.verifiedTitle': 'Restore preview',
  'backup.verifiedBody': 'Integrity checks passed. Choose how this archive is applied.',
  'backup.records': 'Records',
  'backup.counts': (entities: string, claims: string) => `${entities} entities · ${claims} claims`,
  'backup.exportedAt': 'Exported',
  'backup.appVersion': 'App version',
  'backup.integrity': 'Integrity',
  'backup.integrityVerified': 'Verified',
  'backup.warnings': 'Warnings',
  'backup.errors': 'Errors',
  'backup.mode': 'Restore mode',
  'backup.modeReplace': 'Replace the current library',
  'backup.modeMerge': 'Merge into the current library',
  'backup.duplicatePolicy': 'Duplicate ids',
  'backup.duplicateSkip': 'Keep existing records (skip duplicates)',
  'backup.duplicateOverwrite': 'Replace existing records (overwrite)',
  'backup.confirmReplace': 'Replace library',
  'backup.confirmMerge': 'Merge backup',
  'backup.cancel': 'Cancel',
  'backup.applied': 'Backup restored',
  'backup.appliedBody': (entities: string, claims: string) => `${entities} entities and ${claims} claims applied atomically.`,
  'backup.applyFailed': 'Backup restore failed',
  'backup.close': 'Close backup preview',
  // Applied-but-no-recovery-copy outcome (#1333): the archive genuinely applied,
  // so the title must say that AND say the previous library has no safety copy.
  'backup.appliedNoBackupTitle': 'Backup applied — but no recovery copy was kept',
  // Screen-reader announcements for the restore outcome (#1333).
  'backup.announceApplied': (entities: string, claims: string) =>
    `Backup restored: ${entities} entities and ${claims} claims applied.`,
  'backup.announceAppliedNoBackup': (entities: string, claims: string) =>
    `Backup restored ${entities} entities and ${claims} claims, but no recovery copy of the previous library was kept.`,
  'backup.announceApplyFailed': 'Backup restore failed',
  // Pre-apply guard (#1333): a replacement whose recovery snapshot is a known
  // exclusion offers a manual backup before the user commits.
  'backup.preApplyNoRecoveryCopyTitle': 'No automatic recovery copy would be kept',
  'backup.preApplyNoRecoveryCopyEncrypted':
    'This workspace is encrypted, so recovery copies are never kept in this browser. Download a manual backup of the current library first if you may want it back.',
  'backup.preApplyNoRecoveryCopyTooLarge':
    'The current library is estimated too large for this browser to keep as a recovery copy. Download a manual backup first if you may want the current library back.',
  'backup.preApplyNoRecoveryCopyUnserializable':
    'The current library could not be serialized for a recovery copy. Download a manual backup first if you may want it back.',
  'backup.preApplyDownloadFirst': 'Download a manual backup first',
  'backup.preApplyDownloading': 'Building manual backup…',
} as const

/** Typed `translate` helper bound to the backup message scope. */
export const translate = makeT(messages)
