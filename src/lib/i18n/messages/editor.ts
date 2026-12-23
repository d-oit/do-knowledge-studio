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
  /** Short chip label for the session-only state; the full sentence above
   * stays in the live region (sr-only span) and the chip's title tooltip. */
  'editor.status.sessionOnlyShort': 'Session only',
  /** Live-region text when a draft write failed (quota or validation). */
  'editor.status.draftError': 'Could not save draft',
  /** Visual-only confirmation beat after a library commit; screen readers
   * already hear the announcer, so this span is aria-hidden. */
  'editor.status.savedToLibrary': 'Saved to library',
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
  /** Retry button shown next to a failed draft write. */
  'editor.action.retry': 'Retry',
  /** Accessible label of the retry action (visible label is just "Retry"). */
  'editor.action.retryAria': 'Retry draft save',
  /** Accessible name of the rich-text formatting toolbar. */
  'editor.toolbar.formatting': 'Formatting',
  'editor.toolbar.bold': 'Bold',
  'editor.toolbar.italic': 'Italic',
  'editor.toolbar.heading1': 'Heading 1',
  'editor.toolbar.heading2': 'Heading 2',
  'editor.toolbar.bulletList': 'Bullet list',
  'editor.toolbar.numberedList': 'Numbered list',
  'editor.toolbar.quote': 'Quote',
  'editor.toolbar.code': 'Code',
  'editor.toolbar.insertLink': 'Insert link',
  /** Toggle that reveals the metadata and source group. */
  'editor.toolbar.advanced': 'Advanced',
  /** Summary shown beside the collapsed advanced toggle. */
  'editor.toolbar.advancedHint': 'Source URL, tags',
  /** Accessible label of the entity name input. */
  'editor.header.nameLabel': 'Entity name',
  /** Placeholder of the entity name input. */
  'editor.header.namePlaceholder': 'Entity name…',
  /** Accessible label of the description textarea. */
  'editor.header.descriptionLabel': 'Description',
  /** Placeholder of the description textarea. */
  'editor.header.descriptionPlaceholder': 'A short description (optional)…',
  /** Last-edited hint; the formatted date is interpolated. */
  'editor.header.edited': (date: string) => `Edited ${date}`,
  /** Placeholder of the add-tag input. */
  'editor.tags.addPlaceholder': 'add tag',
  /** Accessible label of the add-tag input and button. */
  'editor.tags.addLabel': 'Add tag',
  /** Accessible label of the remove-tag button; the tag is interpolated. */
  'editor.tags.removeLabel': (tag: string) => `Remove tag ${tag}`,
  /** Heading of the advanced metadata group. */
  'editor.advanced.title': 'Metadata & source',
  /** Explanation shown inside the advanced metadata group. */
  'editor.advanced.description':
    'Optional context that helps you find and revisit this note later. Tags stay visible above for quick editing.',
  /** Label of the source URL input. */
  'editor.advanced.sourceUrl': 'Source URL',
  /** Placeholder of the source URL input. */
  'editor.advanced.sourceUrlPlaceholder': 'https://…',
  /** Label of the aliases input. */
  'editor.advanced.aliases': 'Aliases',
  /** Explanation shown with the aliases input. */
  'editor.advanced.aliasesHint':
    'Other names this note goes by. Search finds it by any of them.',
  /** Accessible label of the remove-alias button; the alias is interpolated. */
  'editor.advanced.removeAlias': (alias: string) => `Remove alias ${alias}`,
  /** Placeholder of the aliases input. */
  'editor.advanced.aliasesPlaceholder': 'e.g. second brain',
  /** Button that adds the typed alias. */
  'editor.advanced.addAlias': 'Add',
  /** Heading listing a custom type's fields; the type label is interpolated. */
  'editor.properties.fieldsHeading': (label: string) => `${label} fields`,
  /** Placeholder for a custom property input; the field label is interpolated. */
  'editor.properties.placeholder': (label: string) => `Enter ${label}…`,
  /** Toggle that reveals the template picker menu. */
  'editor.template.toggle': 'Start from a template',
  /** Placeholder shown in the markdown preview when there is no content. */
  'editor.preview.empty': '_Nothing to preview._',
  /** Accessible label of the editor-content loading fallback. */
  'editor.content.loading': 'Editor content loading',
  /** Placeholder shown in an empty editor. */
  'editor.content.placeholder': 'Start writing. Use markdown for headings, lists, and emphasis…',
  /** Accessible label of the editor textarea. */
  'editor.content.ariaLabel': 'Editor content',
} as const

/** Typed `translate` helper bound to the editor message scope. */
export const translate = makeT(messages)
