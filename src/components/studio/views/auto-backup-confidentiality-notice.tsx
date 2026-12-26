'use client'

import { AlertTriangle, Lock } from 'lucide-react'
import { translate as t } from '@/lib/i18n/messages/auto-backup'

/** Warning box styling shared with the panel. */
const NOTICE_CLASS = 'mt-4 rounded-md border border-border bg-muted/40 p-3'
/** Acknowledgment checkbox row styling. */
const ACK_ROW_CLASS = 'mt-2 flex items-start gap-2 text-caption text-ink'

interface AutoBackupConfidentialityNoticeProps {
  /** True when the workspace uses at-rest encryption. */
  atRestEnabled: boolean
  /** True when the user has acknowledged plaintext archives. */
  acknowledged: boolean
  /** Called when the user checks the acknowledgment checkbox. */
  onAcknowledge: () => void
  /** Called to navigate to the encrypted export view. */
  onOpenEncryptedExport: () => void
}

/**
 * Confidentiality notice for folder archives (#1455 PR 5).
 *
 * When the workspace uses at-rest encryption, folder archives (.dksb) are
 * NOT encrypted — the corpus is encrypted in IndexedDB, but the backup file
 * written to the chosen folder is plaintext. The user must explicitly
 * acknowledge this before the first write. This is a one-time acknowledgment,
 * not a per-run prompt.
 *
 * Extracted from the panel to keep it under the 500-LOC limit.
 */
export const AutoBackupConfidentialityNotice = ({
  atRestEnabled,
  acknowledged,
  onAcknowledge,
  onOpenEncryptedExport,
}: AutoBackupConfidentialityNoticeProps) => {
  if (!atRestEnabled) {
    // Workspace encryption is off — show the standard unencrypted warning.
    return (
      <div role="note" className={NOTICE_CLASS}>
        <p className="flex items-start gap-2 text-caption text-ink-mute">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('autoBackup.folderUnencryptedWarning')}</span>
        </p>
        <button
          type="button"
          onClick={onOpenEncryptedExport}
          className="mt-2 min-h-touch rounded-md px-2 py-1 text-caption font-medium text-ink-soft underline-offset-2 transition-colors hover:text-ink hover:underline focus-ring"
        >
          {t('autoBackup.openEncryptedExport')}
        </button>
      </div>
    )
  }

  if (acknowledged) {
    // At-rest is on and the user has acknowledged — show a persistent reminder.
    return (
      <div role="note" className={NOTICE_CLASS}>
        <p className="flex items-start gap-2 text-caption text-ink-mute">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('autoBackup.plaintextAcknowledgedNotice')}</span>
        </p>
      </div>
    )
  }

  // At-rest is on but NOT acknowledged — require explicit acknowledgment.
  return (
    <div role="alert" className={NOTICE_CLASS}>
      <p className="flex items-start gap-2 text-caption text-ink">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-clay" aria-hidden="true" />
        <span>{t('autoBackup.plaintextAckRequired')}</span>
      </p>
      <label className={ACK_ROW_CLASS}>
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={onAcknowledge}
          className="mt-0.5 h-4 w-4 shrink-0 accent-saffron focus-ring"
        />
        <span>{t('autoBackup.plaintextAckCheckbox')}</span>
      </label>
      <button
        type="button"
        onClick={onOpenEncryptedExport}
        className="mt-2 min-h-touch rounded-md px-2 py-1 text-caption font-medium text-ink-soft underline-offset-2 transition-colors hover:text-ink hover:underline focus-ring"
      >
        {t('autoBackup.openEncryptedExport')}
      </button>
    </div>
  )
}
