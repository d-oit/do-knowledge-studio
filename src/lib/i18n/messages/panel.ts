/**
 * Right-panel i18n messages (plan 264 #21).
 *
 * User-facing strings for the right sidebar: the search, inspector and
 * citations panels, their empty states, and the shared close button.
 */
import { makeT } from '@/lib/i18n/t'

const messages = {
  /** Heading of the search panel. */
  'panel.search.title': 'Search',
  /** Heading of the entity inspector. */
  'panel.inspector.title': 'Inspector',
  /** Inspector body when the library has no entity to inspect. */
  'panel.inspector.empty': 'Select a node to inspect.',
  /** Connections section heading; interpolates the link count. */
  'panel.inspector.connections': (count: string) => `Connections (${count})`,
  /** Related-entities section heading. */
  'panel.inspector.related': 'Related',
  /** Inspector action that opens the entity editor. */
  'panel.inspector.edit': 'Edit',
  /** Inspector action that deletes the inspected entity. */
  'panel.inspector.delete': 'Delete',
  /** Reason label: entities share an alias. */
  'panel.inspector.reason.alias': 'shared alias',
  /** Reason label: entities share a tag. */
  'panel.inspector.reason.tag': 'shared tag',
  /** Reason label: entities are explicitly linked. */
  'panel.inspector.reason.linked': 'linked',
  /** Reason label: entities share title or description terms. */
  'panel.inspector.reason.wording': 'similar wording',
  /** Heading of the cited-sources panel. */
  'panel.citations.title': 'Cited sources',
  /** Empty-state copy for the cited-sources panel. */
  'panel.citations.empty':
    'When the assistant cites your library, the sources appear here for verification.',
  /** Footnote counting the local entities the assistant was grounded in. */
  'panel.citations.grounded': (count: string) => `Grounded in ${count} local entities`,
  /** Accessible name and tooltip of the panel close button. */
  'panel.close': 'Close panel',
} as const

/** Typed `translate` helper bound to the right-panel message scope. */
export const translate = makeT(messages)
