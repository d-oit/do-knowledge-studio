/**
 * Automatic backup messages (ADR 059, issue #1136).
 *
 * All user-facing auto-backup copy lives here so localization never reaches
 * into the panel or banner markup.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  'autoBackup.title': 'Automatic backups',
  'autoBackup.description':
    'Write a verified .dksb archive into a folder you choose on a schedule. The archive covers the knowledge corpus; chat history and synthesis proposals are not included.',
  'autoBackup.cadence': 'Schedule',
  'autoBackup.cadenceOff': 'Off',
  'autoBackup.cadenceDaily': 'Daily',
  'autoBackup.cadenceWeekly': 'Weekly',
  'autoBackup.keepLast': 'Archives to keep',
  'autoBackup.keepLastHelp': 'Older archives in the folder are deleted beyond this count.',
  'autoBackup.folder': 'Backup folder',
  'autoBackup.chooseFolder': 'Choose folder',
  'autoBackup.reconnect': 'Reconnect folder',
  'autoBackup.disconnect': 'Disconnect folder',
  'autoBackup.folderNone': 'No folder connected — automatic backups stay off until one is chosen.',
  'autoBackup.folderConnected': (name: string) => `Backups write into “${name}”.`,
  'autoBackup.needsReconnect':
    'The browser revoked the folder permission; reconnect to continue automatic backups.',
  'autoBackup.backupNow': 'Back up now',
  'autoBackup.backingUp': 'Building archive…',
  'autoBackup.backupDone': (name: string) => `Saved ${name}.`,
  'autoBackup.backupFailed': 'Automatic backup could not be written',
  'autoBackup.cleanupFailed': 'The backup was written, but an older archive could not be removed.',
  'autoBackup.settingsSaveFailed':
    'The schedule change could not be saved and may not survive a reload.',
  'autoBackup.cadenceSuggested': (label: string) => `Suggested: ${label}.`,
  'autoBackup.folderUnencryptedWarning':
    'Folder archives (.dksb) are written unencrypted — even with workspace encryption on, anyone who can read the folder can read them. For a passphrase-protected copy, use the encrypted export.',
  'autoBackup.openEncryptedExport': 'Open encrypted export',
  'autoBackup.noFolderForManual': 'Connect a backup folder first.',
  'autoBackup.needsReconnectManual':
    'Reconnect the backup folder to grant write permission.',
  'autoBackup.emptyCorpusManual': 'Nothing to back up yet — the library is empty.',
  'autoBackup.unchangedManual':
    'Already backed up — the corpus has not changed since the last run.',
  'autoBackup.notReadyManual':
    'The library is still loading or locked. Try again once the workspace is ready.',
  'autoBackup.destinationChangedDuringRun':
    'The backup finished, but the connected folder changed. Check the archive and run again.',
  'autoBackup.destinationChangedBeforeRun':
    'The backup folder changed or was disconnected before the backup started.',
  'autoBackup.plaintextAckRequired':
    'Workspace encryption is on, but folder archives (.dksb) are written unencrypted — anyone who can read the backup folder can read your library. Acknowledge below to allow plaintext archives, or use encrypted export instead.',
  'autoBackup.plaintextAckCheckbox':
    'I understand that backup archives in this folder are not encrypted.',
  'autoBackup.plaintextAcknowledgedNotice':
    'Folder archives are written unencrypted, even though workspace encryption is on. Use encrypted export for a passphrase-protected copy.',
  'autoBackup.plaintextNotApprovedManual':
    'Workspace encryption is on. Acknowledge that folder archives are unencrypted below, then run the backup again.',
  'autoBackup.lastRun': 'Last automatic backup',
  'autoBackup.never': 'Never',
  'autoBackup.unavailable':
    'This browser cannot write to a chosen folder. Use the reminder to download verified backups instead.',
  'autoBackup.reminderBody':
    'It has been a while since your last verified backup. The browser profile is the only copy of this workspace.',
  'autoBackup.reminderDownload': 'Download backup now',
  'autoBackup.reminderDismiss': 'Dismiss reminder',
  'autoBackup.reminderDone': 'Backup downloaded',
}

export const translate = makeT(messages)
