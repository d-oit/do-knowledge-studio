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
  'autoBackup.notDue': 'Next scheduled backup is not due yet.',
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
