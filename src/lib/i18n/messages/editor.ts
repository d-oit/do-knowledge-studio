/**
 * Editor chrome i18n messages (#1335/#1336).
 *
 * Copy for the editor status bar and mode selector. The status strings
 * distinguish four honest states: unsaved library changes, a recoverable
 * localStorage draft, session-only editing (at-rest encryption excludes
 * drafts), and a persistence failure.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Live-region text while form values differ from the stored entity. */
  'editor.status.unsavedChanges': 'Unsaved changes',
  /** Live-region text once a draft write landed in localStorage. */
  'editor.status.draftSaved': 'Draft saved',
  /** Live-region text while at-rest encryption excludes draft persistence. */
  'editor.status.sessionOnly':
    'Session only — drafts are not persisted while the workspace is encrypted',
  /** Live-region text when a draft write failed (quota or validation). */
  'editor.status.draftError': 'Could not save draft',
  /** Word count suffix. */
  'editor.status.words': 'words',
  /** Character count suffix. */
  'editor.status.chars': 'chars',
  /** Accessible label of the editor mode radio group. */
  'editor.mode.groupLabel': 'Editor mode',
  'editor.mode.edit': 'Edit',
  'editor.mode.preview': 'Preview',
  'editor.mode.split': 'Split',
  /** Discard button, shown for the entity being edited. */
  'editor.action.discard': 'Discard changes',
  /** Save button for the entity being edited. */
  'editor.action.commit': 'Commit changes',
  /** Save button for a new entity. */
  'editor.action.saveNew': 'Save to library',
} as const

/** Typed `translate` helper bound to the editor message scope. */
export const translate = makeT(messages)
