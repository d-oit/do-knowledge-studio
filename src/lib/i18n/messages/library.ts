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
  /** Validation: entity name is required. */
  'library.entity.emptyName': 'Entity name cannot be empty',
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
} as const

/** Typed `translate` helper bound to the library message scope. */
export const translate = makeT(messages)
