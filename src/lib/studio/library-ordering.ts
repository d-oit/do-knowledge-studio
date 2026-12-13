import type { Entity } from './types'

/** Fields the library can order entities by while browsing. */
export type LibrarySortField = 'name' | 'created' | 'updated'

/** Direction the library orders entities in. */
export type LibrarySortDir = 'asc' | 'desc'

/**
 * Sorts entities by the given field and direction ('updated' is the default).
 * Shared by the browse path (store selector) and the search-time field sorts
 * so both paths apply identical ordering semantics (#1337).
 */
export const sortEntitiesBy = (
  entities: Entity[],
  sortBy: LibrarySortField,
  sortDir: LibrarySortDir,
): Entity[] =>
  [...entities].sort((a, b) => {
    let cmp = 0
    if (sortBy === 'name') cmp = a.name.localeCompare(b.name)
    else if (sortBy === 'created') cmp = a.createdAt.localeCompare(b.createdAt)
    else cmp = a.updatedAt.localeCompare(b.updatedAt)
    return sortDir === 'asc' ? cmp : -cmp
  })
