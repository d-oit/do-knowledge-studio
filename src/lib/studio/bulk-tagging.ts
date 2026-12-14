/**
 * Library bulk tagging (#1342).
 *
 * Pure planning for reversible bulk tag changes: given the CURRENT corpus and
 * the requested ids, produce the minimal set of entity replacements that
 * realize "add/remove one tag". Callers commit the plan through
 * `commitEntities` so the whole batch is one history step; an empty plan means
 * a no-op and must not create a history entry.
 */
import type { Entity } from './types'

export const BULK_TAG_ADD = 'add' as const
export const BULK_TAG_REMOVE = 'remove' as const

/** The one tag operation a bulk action can apply. */
export type BulkTagOperation = typeof BULK_TAG_ADD | typeof BULK_TAG_REMOVE

/** What the bulk action bar asks the store to do, in one commit. */
export interface BulkTagChangeInput {
  ids: readonly string[]
  tag: string
  operation: BulkTagOperation
}

/** Counts the action bar announces after a commit attempt. */
export interface BulkTagCommitOutcome {
  /** Records actually written (always one `commitEntities` batch). */
  changedCount: number
  /** Requested ids absent from the corpus at commit time (skipped). */
  missingCount: number
  /** Records already in the target state (skipped, timestamp untouched). */
  skippedCount: number
}

/** A plan against a corpus snapshot; preview and commit share this shape. */
export interface BulkTagPlan {
  /** Entity replacements for records whose tag set actually changes. */
  changed: Entity[]
  missingIds: string[]
  unchangedIds: string[]
}

/** Trims the typed tag; the trimmed spelling is what gets stored. */
export const normalizeBulkTag = (tag: string): string => tag.trim()

/**
 * Plans one tag operation over `requestedIds` against a corpus snapshot.
 *
 * Tag equality is case-insensitive, matching the entity merge rule, so an add
 * that collides with an existing differently-cased tag is a skip — never a
 * near-duplicate — and a remove drops every case variant. Unchanged and
 * missing records are reported instead of rewritten, so `updatedAt` only
 * moves for records that actually change.
 */
export const planBulkTagChange = (
  entities: readonly Entity[],
  requestedIds: readonly string[],
  rawTag: string,
  operation: BulkTagOperation,
): BulkTagPlan => {
  const tag = normalizeBulkTag(rawTag)
  const changed: Entity[] = []
  const missingIds: string[] = []
  const unchangedIds: string[] = []
  const seen = new Set<string>()
  // One timestamp for the whole batch: the plan is committed as a single
  // history step, so its records share one commit moment.
  const updatedAt = new Date().toISOString()
  for (const id of requestedIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const entity = entities.find((e) => e.id === id)
    if (entity === undefined || tag === '') {
      if (entity === undefined) missingIds.push(id)
      continue
    }
    const lower = tag.toLowerCase()
    const matches = entity.tags.filter((t) => t.toLowerCase() === lower)
    if (operation === BULK_TAG_ADD) {
      if (matches.length > 0) {
        unchangedIds.push(id)
      } else {
        changed.push({ ...entity, tags: [...entity.tags, tag], updatedAt })
      }
    } else if (matches.length === 0) {
      unchangedIds.push(id)
    } else {
      changed.push({
        ...entity,
        tags: entity.tags.filter((t) => t.toLowerCase() !== lower),
        updatedAt,
      })
    }
  }
  return { changed, missingIds, unchangedIds }
}
