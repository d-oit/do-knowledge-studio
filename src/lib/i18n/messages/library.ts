/**
 * Library view i18n messages (#870).
 *
 * User-facing strings for the library view: its hero header, the two empty
 * states (no entities at all, or filters that matched nothing), the sort
 * controls (#1337), and the narrow-width property disclosure (#1338). The
 * semantic-search toggle's labels live in the `search` scope; the advanced
 * filter options are still declared as constants in `library-view.tsx`.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Hero header subtitle of the library view. */
  'library.subtitle': 'Everything you have captured — searchable and filterable offline.',
  /** Empty state headline when the library holds no entities. */
  'library.empty.title': 'No entities yet',
  /** Empty state body inviting the first capture. */
  'library.empty.body':
    'Capture your first thought, concept, person, or project. Everything you save stays local and offline-ready.',
  /** Empty state action that opens a blank entity in the editor. */
  'library.empty.action': 'Create your first entity',
  /** Empty state headline when filters or the query exclude every entity. */
  'library.noMatches.title': 'No matches found',
  /** Empty state body suggesting a wider filter. */
  'library.noMatches.body':
    "Try adjusting your search terms or filters to find what you're looking for.",
  /** Empty state action that drops every filter and query. */
  'library.noMatches.action': 'Clear all filters',
  /** Accessible name of the button that opens an entity from a row. */
  'library.openEntity': (name: string) => `Open ${name}`,
  /** Label for the advanced filters disclosure toggle. */
  'library.advanced.label': 'Advanced filters',
  /** Helper text shown inside the advanced filters panel. */
  'library.advanced.hint': 'Narrow results with type-specific options',
  /** Label for the tag filter input. */
  'library.advanced.tagFilter.label': 'Tag contains',
  /** Placeholder text for the tag filter input. */
  'library.advanced.tagFilter.placeholder': 'e.g. research',
  /** Checkbox label for filtering to entities with descriptions. */
  'library.advanced.hasDescription': 'Only show entities with a description',
  /** Button label to clear only the advanced filter values. */
  'library.advanced.clear': 'Clear advanced filters',
  // Structured property filters (Plan 299, #1461). Only field kinds the type
  // registry declares get an operator, and the field's own label is always
  // part of the accessible name.
  /** Legend of the property-predicate field set. */
  'library.advanced.properties.legend': 'Property filters',
  /** Helper text under the property-predicate field set. */
  'library.advanced.properties.hint':
    'Compare the fields of the active type. Dates accept a range for due dates.',
  /** Option that clears one field's predicate. */
  'library.advanced.properties.none': 'No filter',
  /** Operator label: exact value (also how a select or boolean reads). */
  'library.advanced.properties.op.equals': 'is',
  /** Operator label: substring match. */
  'library.advanced.properties.op.contains': 'contains',
  /** Operator label: value is absent or blank. */
  'library.advanced.properties.op.empty': 'is empty',
  /** Operator label: value is present. */
  'library.advanced.properties.op.notEmpty': 'is not empty',
  /** Operator label: numeric strictly greater. */
  'library.advanced.properties.op.greaterThan': 'is more than',
  /** Operator label: numeric greater or equal. */
  'library.advanced.properties.op.greaterOrEqual': 'is at least',
  /** Operator label: numeric strictly less. */
  'library.advanced.properties.op.lessThan': 'is less than',
  /** Operator label: numeric less or equal. */
  'library.advanced.properties.op.lessOrEqual': 'is at most',
  /** Operator label: date strictly earlier. */
  'library.advanced.properties.op.before': 'is before',
  /** Operator label: date strictly later. */
  'library.advanced.properties.op.after': 'is after',
  /** Operator label: inclusive numeric or date range. */
  'library.advanced.properties.op.between': 'is between',
  /** Joins the two bounds of a range. */
  'library.advanced.properties.rangeSeparator': 'and',
  /** Accessible name of a field's operator select. */
  'library.advanced.properties.operatorLabel': (field: string) => `${field} operator`,
  /** Accessible name of a field's comparison value input. */
  'library.advanced.properties.valueLabel': (field: string) => `${field} value`,
  /** Accessible name of a range's second bound. */
  'library.advanced.properties.valueToLabel': (field: string) => `${field} upper bound`,
  /** Accessible name of the per-field clear button. */
  'library.advanced.properties.clearField': (field: string) => `Clear ${field} filter`,
  /** Relative range preset: the current day. */
  'library.advanced.properties.preset.today': 'today',
  /** Relative range preset: the current calendar month. */
  'library.advanced.properties.preset.thisMonth': 'this month',
  /** Accessible name of a date preset button, e.g. "Due date this month". */
  'library.advanced.properties.presetLabel': (field: string, preset: string) => `${field} ${preset}`,
  /** Names the predicates a type change removed, so results are explained. */
  'library.advanced.properties.dropped': (fields: string) =>
    `Removed property filters the active type no longer declares: ${fields}.`,
  /** Validation: entity name is required. */
  'library.entity.emptyName': 'Entity name cannot be empty',
  // Saved collections strip (ADR 060, #1137).
  /** Disclosure toggle that expands the saved-collections strip. */
  'library.collections.label': 'Collections',
  /** Accessible name of the expanded saved-collections region. */
  'library.collections.panelLabel': 'Saved collections',
  /** Button that saves the Library's active filter state as a new collection. */
  'library.collections.save': 'Save current filters',
  /** Label above the inline save form's name input. */
  'library.collections.nameLabel': 'Collection name',
  /** Placeholder of the collection name input. */
  'library.collections.namePlaceholder': 'e.g. Unverified research this week',
  /** Submit button of the inline save form. */
  'library.collections.confirm': 'Save',
  /** Cancel button shared by the inline save and rename forms. */
  'library.collections.cancel': 'Cancel',
  /** Row action that writes a collection's filters back into the Library. */
  'library.collections.apply': 'Apply',
  /** Row action that renames a collection. */
  'library.collections.rename': 'Rename',
  /** Row action that deletes a collection (never the notes it matched). */
  'library.collections.delete': 'Delete',
  /** Empty state shown when no collections are saved yet. */
  'library.collections.empty':
    'No saved collections yet. Set filters above, then save them here to reopen them later.',
  /** Per-collection match count. */
  'library.collections.count': (count: string) => `${count} ${count === '1' ? 'item' : 'items'}`,
  /** Toast after a collection was saved. */
  'library.collections.saved': (name: string) => `Saved collection "${name}"`,
  /** Toast after a collection's filters were applied. */
  'library.collections.applied': (name: string) => `Showing collection "${name}"`,
  /** Toast after a collection was renamed. */
  'library.collections.renamed': (name: string) => `Collection renamed to "${name}"`,
  /** Toast after a collection was deleted; the notes it matched are untouched. */
  'library.collections.deleted': (name: string) =>
    `Deleted collection "${name}" — your notes are untouched`,
  /** Toast when saving would exceed the collection cap. */
  'library.collections.limitReached': 'You can save up to 50 collections',
  /** Toast when a save or rename collides with an existing collection name. */
  'library.collections.nameTaken': 'A collection with this name already exists',
  /** Toast when a save or rename input fails validation. */
  'library.collections.invalid': 'This collection could not be saved — check the name and filters',
  /** Toast when the renamed or deleted collection is already gone. */
  'library.collections.notFound': 'That collection no longer exists',
  /** Refusal: the description-only toggle cannot be stored in a collection. */
  'library.collections.error.description-only':
    'The description-only filter cannot be saved in a collection — turn it off first',
  /** Refusal: the search query exceeds the collection query cap. */
  'library.collections.error.query-too-long': 'This search query is too long to save in a collection',
  /** Refusal: a collection filters by several types the Library type filter cannot express. */
  'library.collections.error.multiple-types':
    'This collection filters by multiple types, which the Library type filter cannot express',
  /** Refusal: a collection filters by several exact tags the tag filter cannot express. */
  'library.collections.error.multiple-tags':
    'This collection filters by several exact tags, which the Library tag filter cannot express',
  /** Refusal: a collection uses claim/conflict/recency facets the Library does not filter on. */
  'library.collections.error.claim-filters':
    'This collection filters by claim status, confidence, conflicts, or recency, which the Library does not filter on',
  /** Refusal: a stored collection names a type this library no longer defines. */
  'library.collections.error.unknown-type':
    'This collection filters by a type this library no longer defines',
  /** Refusal: property predicates were active with no custom type selected. */
  'library.collections.error.property-without-type':
    'Property filters need a custom type — select the type before saving',
  /** Refusal: a collection compares a field the live type no longer declares. */
  'library.collections.error.unknown-property':
    'This collection filters by a property field this library no longer defines',
  /** Refusal: a collection carries a property-filter version this build cannot read. */
  'library.collections.error.unsupported-property-version':
    'This collection was saved by a newer version and its property filters cannot be read here',
  /** Accessible name of the sort-field selector. */
  'library.sort.ariaLabel': 'Sort by',
  /** Visible field names used in the selector options and order announcements. */
  'library.sort.fieldName': 'Name',
  'library.sort.fieldCreated': 'Created',
  'library.sort.fieldUpdated': 'Updated',
  /** Selector options; Relevance is only offered while a query is active (#1337). */
  'library.sort.optionRelevance': 'Sort: Relevance',
  'library.sort.optionName': 'Sort: Name',
  'library.sort.optionCreated': 'Sort: Created',
  'library.sort.optionUpdated': 'Sort: Updated',
  /** Direction words used in the active-order announcement. */
  'library.sort.dirAsc': 'ascending',
  'library.sort.dirDesc': 'descending',
  /** Announced active order: relevance keeps its own fixed direction. */
  'library.sort.statusRelevance': 'Results are ranked by relevance, highest first.',
  'library.sort.statusField': (field: string, dir: string) => `Sorted by ${field} in ${dir} order.`,
  /** Direction toggle names announce what activation will do (#1337). */
  'library.sort.toAscending': 'Sort ascending',
  'library.sort.toDescending': 'Sort descending',
  /** Name of the inert direction toggle while relevance ordering is active. */
  'library.sort.relevanceDirectionNote':
    'Relevance order is always highest first. Choose Name, Updated, or Created to sort in a direction.',
  /** Narrow-width property disclosure (#1338). */
  'library.properties.show': 'Show properties',
  'library.properties.hide': 'Hide properties',
  'library.properties.showWithCount': (count: string, total: string) =>
    `Show properties, ${count} of ${total} set`,
  'library.properties.hideWithCount': (count: string, total: string) =>
    `Hide properties, ${count} of ${total} set`,
  /** Missing values are distinguishable from values that are present but empty. */
  'library.properties.notSet': 'Not set',
  'library.properties.emptyValue': 'Empty value',
  // Bulk selection and tagging (#1342).
  /** Labelled toggle entering selection mode (44px target). */
  'library.bulk.selectRecords': 'Select records',
  /** Labelled toggle leaving selection mode (44px target). */
  'library.bulk.exitSelection': 'Exit selection',
  /** Always-visible selected count in the bulk action bar. */
  'library.bulk.selectedCount': (count: string) => `${count} selected`,
  /** Selects every record on the visible page into the selection. */
  'library.bulk.selectVisible': 'Select visible',
  /** Always-visible cancel that exits selection mode. */
  'library.bulk.cancel': 'Cancel',
  /** Accessible name of the add/remove tag operation group. */
  'library.bulk.tagActionLabel': 'Tag action',
  /** Operation choice: add the typed tag. */
  'library.bulk.addTag': 'Add tag',
  /** Operation choice: remove the typed tag. */
  'library.bulk.removeTag': 'Remove tag',
  /** Input placeholder while adding. */
  'library.bulk.addPlaceholder': 'Tag to add…',
  /** Input placeholder while removing. */
  'library.bulk.removePlaceholder': 'Tag to remove…',
  /** Accessible name of the apply-scope group. */
  'library.bulk.scopeLabel': 'Apply to',
  /** Scope choice: only the currently selected records. */
  'library.bulk.scopeSelected': 'Selected records',
  /** Scope choice: every record the current filters match, selected or not. */
  'library.bulk.scopeAllFiltered': (count: string) => `All ${count} filtered`,
  /** Count preview before applying. */
  'library.bulk.willAffect': (count: string) =>
    `Will affect ${count} ${count === '1' ? 'record' : 'records'}`,
  /** Apply button of the bulk action bar. */
  'library.bulk.apply': 'Apply tags',
  /** Undo action shown after a successful bulk apply. */
  'library.bulk.undo': 'Undo tag change',
  /** Accessible name of the bulk action bar region. */
  'library.bulk.barLabel': 'Bulk tagging',
  /** Per-row selection checkbox name. */
  'library.bulk.rowCheckboxLabel': (name: string) => `Select ${name}`,
  /** Column header of the selection checkbox column. */
  'library.bulk.columnHeader': 'Select',
  /** Announced outcome after tags were added. */
  'library.bulk.announce.added': (count: string, tag: string) =>
    `Added tag "${tag}" to ${count} ${count === '1' ? 'record' : 'records'}`,
  /** Announced outcome after tags were removed. */
  'library.bulk.announce.removed': (count: string, tag: string) =>
    `Removed tag "${tag}" from ${count} ${count === '1' ? 'record' : 'records'}`,
  /** Announced outcome when nothing changed (already tagged, or ids missing). */
  'library.bulk.announce.noChanges': 'No records changed',

  // Filterable claims list (#1343).
  /** Section heading of the claims list. */
  'library.claims.title': 'Claims',
  /** Result count next to the heading; `n` arrives as the raw count string. */
  'library.claims.count': (n: string) => `${n} ${n === '1' ? 'claim' : 'claims'}`,
  /** Button that leaves the claims list back to entity browsing. */
  'library.claims.exit': 'All entities',
  /** Accessible label of the statement-text filter input. */
  'library.claims.searchLabel': 'Filter claims by statement',
  /** Placeholder of the statement-text filter input. */
  'library.claims.searchPlaceholder': 'e.g. local-first',
  /** Visible label of the verification-state filter. */
  'library.claims.verificationLabel': 'Verification',
  /** Option that removes the verification-state filter. */
  'library.claims.verificationAll': 'All states',
  /** Label prefixing the owner note name on a row. */
  'library.claims.ownerLabel': 'Note',
  /** Labeled state for a claim whose owner note no longer exists. */
  'library.claims.ownerMissing': 'Note deleted',
  /** Chip naming the owner note the list is scoped to. */
  'library.claims.ownerChip': (name: string) => `Note: ${name}`,
  /** Accessible label of the button that removes the owner-note scope. */
  'library.claims.ownerChipClear': 'Clear note filter',
  /** Empty state headline when the corpus holds no claims at all. */
  'library.claims.empty.title': 'No claims yet',
  /** Empty state body pointing at where claims are created. */
  'library.claims.empty.body':
    'Select text in the editor and mark it as a claim to add evidence and verification.',
  /** No-match headline when filters exclude every claim. */
  'library.claims.noMatches.title': 'No claims match',
  /** No-match body suggesting a wider filter. */
  'library.claims.noMatches.body':
    'Try a different statement filter or verification state, or clear the note filter.',
  /** No-match action that resets every claims-list filter. */
  'library.claims.noMatches.action': 'Clear claim filters',
  /** Live-region announcement of the visible row count; `n` is the raw count string. */
  'library.claims.visibleCount': (n: string) =>
    `Showing ${n} ${n === '1' ? 'claim' : 'claims'}`,
  /** Toast when the claim handed off from Home, timeline, or review is gone. */
  'library.claims.targetMissing': 'That claim no longer exists',
  /** Toast when a claim's owner note is gone, so the claim cannot be opened. */
  'library.claims.ownerMissingToast': "This claim's note was deleted, so it can't be opened",
  /** Editor affordance returning to the claims list after landing on a claim. */
  'library.claims.backToList': 'Back to claims list',
  /** Announced after the Library undo restored the bulk step. */
  'library.bulk.announce.undone': 'Undid the last tag change',
  /** Accessible label of the type filter button group. */
  'library.typeFilter.label': 'Filter by type',
  /** Result count while the list is capped; visible and total counts interpolated. */
  'library.footer.showingCapped': (visible: string, total: string) =>
    `Showing ${visible} of ${total} entities`,
  /** Result count when every entity is visible; count interpolated. */
  'library.footer.showingCount': (count: string) =>
    `Showing ${count} ${count === '1' ? 'entity' : 'entities'}`,
  /** Button that expands the list beyond the initial cap; total interpolated. */
  'library.footer.showAll': (total: string) => `Show all ${total} entities`,
  /** Button that collapses the expanded list. */
  'library.footer.showFewer': 'Show fewer',
  /** Heading of the integrity/duplicate health panel. */
  'library.health.title': 'Library health',
  /** Badge counting export-blocking issues; count interpolated. */
  'library.health.toFix': (count: string) => `${count} to fix`,
  /** Badge counting non-blocking warnings; count interpolated. */
  'library.health.toReview': (count: string) => `${count} to review`,
  /** Action that merges a duplicate pair into the first record. */
  'library.health.mergeFirst': 'Merge into the first',
  /** Count of findings hidden while collapsed; count interpolated. */
  'library.health.moreFindings': (count: string) =>
    `${count} more ${count === '1' ? 'finding' : 'findings'}.`,
  /** Confirmation dialog title before merging duplicate entities. */
  'library.health.mergeTitle': 'Merge these entities?',
  /** Confirmation dialog body naming the records; loser and survivor interpolated. */
  'library.health.mergeBody': (loser: string, survivor: string) =>
    `“${loser}” is folded into “${survivor}”. Its claims, links, and tags move across. Undo restores both.`,
  /** Confirmation dialog confirm button. */
  'library.health.mergeConfirm': 'Merge',
  /** Placeholder of the library search input. */
  'library.searchPlaceholder': 'Filter by name, description, or tag…',
  /** Accessible label of the library search input. */
  'library.searchAriaLabel': 'Search library',
  /** Button that clears the search query. */
  'library.clearSearch': 'Clear search',
  /** Accessible name of the grid/list view-mode toggle group. */
  'library.viewMode.label': 'View mode',
  /** Grid view-mode toggle. */
  'library.viewMode.grid': 'Grid view',
  /** List view-mode toggle. */
  'library.viewMode.list': 'List view',
  /** Button that starts a new entity. */
  'library.action.new': 'New',
} as const

/** Keys of the library message scope, for tables that map data onto copy. */
export type LibraryMessageKey = keyof typeof messages

/** Typed `translate` helper bound to the library message scope. */
export const translate = makeT(messages)
