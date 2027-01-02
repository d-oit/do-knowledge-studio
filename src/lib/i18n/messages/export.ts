/**
 * Export/import view i18n messages (N5).
 *
 * User-facing strings for the export view family: the export format grid,
 * backup tips, the encrypted-export dialog, and the reset confirmation
 * dialog. The import dropzone/preview dialog live in the `import` scope.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Footer summary of what is stored in the browser. */
  'export.view.counts': (entities: string, claims: string) =>
    `${entities} entities · ${claims} claims · saved to this browser`,
  /** Tooltip for the reset-to-demo button. */
  'export.view.resetTitle': 'Clear the local store and restore the seed entities',
  /** Button that opens the reset confirmation dialog. */
  'export.view.resetButton': 'Reset to demo data',

  /** Export view heading. */
  'export.grid.title': 'Export knowledge',
  /** Export view subtitle. */
  'export.grid.subtitle':
    'Your data is local. Export it whenever you want — for backup, sharing, or migration.',
  /** Empty state headline when there are no entities to export. */
  'export.empty.title': 'No entities to export yet',
  /** Empty state body explaining where exports get their content. */
  'export.empty.body':
    'Exports are built from the entities saved in this browser — create one and it will show up here.',
  /** Button that navigates to the editor when the library is empty. */
  'export.grid.createEntity': 'Create entity',
  /** Hover action label on an available format card. */
  'export.grid.exportNow': 'Export now',
  /** Busy status while an export is running; format name interpolated. */
  'export.grid.exporting': (format: string) => `Exporting ${format}…`,
  /** Label on a format card that is not yet available. */
  'export.grid.notAvailable': 'Not yet available',

  /** Backup tips card heading. */
  'export.backupTips.title': 'Backup tips',
  /** Backup tip: JSON completeness. */
  'export.backupTips.json':
    'JSON exports are the most complete — they preserve all entities, claims, links, and tags.',
  /** Backup tip: PDF/DOCX. */
  'export.backupTips.pdfDocx': 'PDF and DOCX are print-ready — great for sharing or archival.',
  /** Backup tip: encrypted HTML. */
  'export.backupTips.encryptedHtml':
    'Encrypted HTML is safe to email — the recipient needs the password to read it. (AES-256-GCM encrypted.)',
  /** Backup tip: automatic local saving. */
  'export.backupTips.autoSave':
    'Your library is automatically saved to this browser. Export a JSON backup weekly to be safe.',

  /** Pre-import recovery section title. */
  'export.recovery.title': 'Pre-import Recovery Snapshot',
  /** Pre-import recovery section subtitle. */
  'export.recovery.subtitle': 'Available backup captured before an import.',
  /** Tag for immediate pre-import snapshot. */
  'export.recovery.immediateTag': 'Immediate Pre-Import Backup',
  /** Tag for stale pre-import snapshot. */
  'export.recovery.staleTag': 'Older Backup (Stale)',
  /** Action button to restore recovery snapshot. */
  'export.recovery.restoreBtn': 'Restore this snapshot',

  /** Accessible name of the encrypted-export dialog. */
  'export.encrypt.ariaLabel': 'Encrypt export',
  /** Encrypted-export dialog heading. */
  'export.encrypt.title': 'Encrypt export',
  /** Encrypted-export dialog subtitle. */
  'export.encrypt.subtitle': 'AES-256-GCM encryption with PBKDF2 key derivation.',
  /** Password field label. */
  'export.encrypt.passwordLabel': 'Password',
  /** Password input placeholder. */
  'export.encrypt.passwordPlaceholder': 'Choose a strong password',
  /** Accessible label for the visibility toggle when the password is shown. */
  'export.encrypt.hidePassword': 'Hide password',
  /** Accessible label for the visibility toggle when the password is hidden. */
  'export.encrypt.showPassword': 'Show password',
  /** Visibility toggle text when the password is shown. */
  'export.encrypt.hide': 'Hide',
  /** Visibility toggle text when the password is hidden. */
  'export.encrypt.show': 'Show',
  /** Confirmation field label. */
  'export.encrypt.confirmLabel': 'Confirm password',
  /** Confirmation input placeholder. */
  'export.encrypt.confirmPlaceholder': 'Re-enter password',
  /** Inline error when the two passwords differ. */
  'export.encrypt.mismatch': 'Passwords do not match.',
  /** Dialog dismiss action. */
  'export.encrypt.cancel': 'Cancel',
  /** Submit action for the encrypted export. */
  'export.encrypt.submit': 'Encrypt & export',
  /** Submit label while the encrypted export is still running. */
  'export.encrypt.exporting': 'Encrypting…',

  /** Reset confirmation heading. */
  'export.reset.title': 'Reset to demo data?',
  /** Reset confirmation body: what is lost, that it cannot be undone, and the advice to export first. */
  'export.reset.body':
    'This will delete all your entities and claims. This action cannot be undone. Export your data first if you want to keep it.',
  /** Reset dialog dismiss action. */
  'export.reset.cancel': 'Cancel',
  /** Destructive reset action. */
  'export.reset.confirm': 'Reset everything',
  /** Import toasts. The success copy reports the summary the caller computed. */
  'export.import.successTitle': 'Import complete',
  'export.import.successBody': (summary: string) => `${summary} replaced the current library.`,
  /** Refused-backup title: the import landed, so this is a warning, not an error. */
  'export.import.noBackupTitle': 'Imported — but no backup was kept',
  /** Refused-backup reasons; the storage refusal is the fallback. */
  'export.import.noBackupTooLarge':
    'Your previous library was too large for this browser to keep as a recovery copy, so it cannot be restored from here. Export a JSON backup before your next import.',
  'export.import.noBackupUnserializable':
    'Your previous library could not be captured as a recovery copy (an internal serialization error), so it cannot be restored from here. Export a JSON backup before your next import.',
  'export.import.noBackupStorageUnavailable':
    'This browser refused to store a recovery copy, so your previous library cannot be restored from here. Export a JSON backup before your next import.',
  'export.import.noBackupEncrypted':
    'Workspace encryption is on, so no plaintext recovery copy was kept. Restore from an encrypted backup instead.',
  /** The import threw and the store rolled back. */
  'export.import.failedTitle': 'Import failed — state restored',
  /** Export downloaded toasts. */
  'export.download.markdown': 'Markdown export downloaded',
  'export.download.markdownBody': (count: string) => `${count} entities concatenated into one .md file`,
  'export.download.html': 'HTML export downloaded',
  'export.download.htmlBody': 'Self-contained .html page — open in any browser.',
  'export.download.pdf': 'PDF export downloaded',
  'export.download.pdfBody': (count: string) => `${count} entities formatted in a print-ready PDF.`,
  'export.download.pdfFailed': 'PDF export failed',
  'export.download.okf': 'OKF v0.2 bundle exported',
  'export.download.okfBody': (count: string) => `${count} files — consumable by any OKF-aware agent, no SDK required`,
  'export.download.okfFailed': 'OKF export failed',
  'export.download.docx': 'DOCX export downloaded',
  'export.download.docxBody': (count: string) => `${count} entities in a Word document.`,
  'export.download.docxFailed': 'DOCX export failed',
  'export.download.json': 'JSON export downloaded',
  'export.download.jsonBody': (count: string) => `${count} entities exported as JSON.`,
  'export.download.encrypted': 'Encrypted export downloaded',
  'export.download.encryptedBody': 'AES-256-GCM encrypted with PBKDF2 key derivation.',
  'export.download.encryptedFailed': 'Encrypted export failed',
  'export.download.passwordMismatch': 'Password fields must match and not be empty.',
  /** Import toasts. */
  'export.import.failed': 'Import failed',
  'export.import.unreadable': 'Could not read the file.',
  'export.import.unzipFailed': 'Could not unzip the archive.',
  'export.import.partial': 'Partial import',
  'export.import.partialBody': (count: string, detail: string) => `${count} file(s) skipped — ${detail}`,
  'export.import.restoredDemo': 'Restored to demo data',
  'export.import.restoredDemoBody': 'All entities and claims have been reset to the seed dataset.',
  /** Offline cache toasts. */
  'export.cache.cleared': 'Offline cache cleared',
  'export.cache.clearedBody': (count: string) => `Cleared ${count} cache storage container(s).`,
  'export.cache.clearedEmpty': 'No offline caches found.',
  'export.cache.clearFailed': 'Failed to clear offline cache',
  /** Title/tooltip of the clear-offline-cache button and its confirm dialog title. */
  'export.cache.clearButtonTitle': 'Clear service worker offline response cache',
  /** Visible label of the clear-offline-cache button and confirm action. */
  'export.cache.clearButton': 'Clear offline cache',
  /** Confirm dialog title before clearing the cache. */
  'export.cache.clearConfirmTitle': 'Clear offline response cache?',
  /** Confirm dialog body explaining what clearing the cache does. */
  'export.cache.clearConfirmBody':
    'This will purge saved API and asset responses from CacheStorage. Precaching will resume on next reload.',
  /** Export scope and dependency preflight (Issue #1449). */
  'export.scope.title': 'Export scope',
  'export.scope.subtitle':
    'Choose what leaves this browser. The whole workspace stays the default, and the backup path is unchanged.',
  'export.scope.legend': 'What to export',
  'export.scope.workspace': 'Whole workspace',
  'export.scope.workspaceHint': 'Every entity and claim — the full backup path.',
  'export.scope.entities': 'Chosen records',
  'export.scope.tag': 'Everything tagged',
  'export.scope.savedSearch': 'Saved collection',
  'export.scope.filter': 'Filter records',
  'export.scope.selectAll': 'Select all shown',
  'export.scope.clearAll': 'Clear selection',
  'export.scope.listEmpty': 'No record matches this filter.',
  'export.scope.noTags': 'No tags in this library yet.',
  'export.scope.noCollections': 'No saved collections yet — save one from the Library first.',
  'export.scope.truncated': (shown: string, total: string) =>
    `Showing ${shown} of ${total} records — use the filter to reach the rest.`,
  'export.scope.checkedCount': (count: string, total: string) => `${count} of ${total} records chosen.`,
  'export.scope.linksLegend': 'Links to unselected records',
  'export.scope.linksStub': 'Keep the target id as a stub',
  'export.scope.linksStubHint':
    'The reference survives and its target id is disclosed; the target record is not included.',
  'export.scope.linksDrop': 'Remove them',
  'export.scope.linksDropHint': 'The link is removed from the file and reported as skipped.',
  'export.scope.inbound': 'Include links pointing into the selection',
  'export.scope.inboundHint': 'Adds foreign-id stubs whose source record is not exported.',
  /** Preflight shown before the export runs. */
  'export.scope.preview.title': 'Before you export',
  'export.scope.preview.included': (entities: string, claims: string, links: string, tags: string) =>
    `Included: ${entities} entities · ${claims} claims · ${links} links · ${tags} tags.`,
  'export.scope.preview.excluded': (entities: string, claims: string, links: string, tags: string) =>
    `Left out: ${entities} entities · ${claims} claims · ${links} links · ${tags} tags.`,
  'export.scope.preview.dependencies': (count: string, names: string) =>
    `${count} dependency stub(s) name records that stay in this browser: ${names}.`,
  'export.scope.preview.missing': (count: string) =>
    `${count} selected record(s) no longer exist and will be skipped.`,
  'export.scope.preview.removedLinks': (count: string) =>
    `${count} link(s) will be removed by the link policy.`,
  'export.scope.preview.canvas': (count: string) =>
    `${count} graph or mind-map item(s) point outside the selection and are left out.`,
  'export.scope.preview.unsupported':
    'Attachments are not part of any export format — they stay in this browser.',
  'export.scope.preview.unsupportedFacet':
    'This collection filters by claim conflicts; that facet is not evaluated for export.',
  'export.scope.preview.empty':
    'Nothing is in scope, so export is blocked. The whole workspace is not substituted.',
  'export.scope.preview.workspace':
    'The whole workspace is exported, exactly as the backup path always did.',
  /** Completion copy derived from the real result. */
  'export.result.scopeLine': (included: string, total: string) =>
    `${included} of ${total} entities selected — unselected records are not in this file.`,
  'export.result.stubLine': (count: string) =>
    `${count} link reference(s) to unselected records kept as id stubs.`,
  'export.result.partial': (included: string, total: string, skipped: string) =>
    `Exported ${included} of ${total} entities — ${skipped} record(s) skipped`,
  'export.result.partialBody': (clauses: string) =>
    `The file is complete for what it holds, but it is not a full copy of your selection: ${clauses}.`,
  'export.result.missingClause': (count: string) => `${count} selected record(s) no longer exist`,
  'export.result.removedLinksClause': (count: string) =>
    `${count} outgoing link(s) removed by the link policy`,
  'export.result.empty': 'Nothing selected — export cancelled',
  'export.result.emptyBody':
    'No records are in the current scope. The full workspace was not substituted; choose at least one record, tag, or collection.',
}


/** Typed `translate` helper bound to the export view message scope. */
export const translate = makeT(messages)