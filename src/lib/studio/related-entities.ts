/**
 * Related entities for the inspector (Plan 242 Wave 2).
 *
 * Deliberately lexical and synchronous: opening the inspector must never wait
 * for an embedding model or download one, so this scores what is already
 * loaded — shared aliases, tags, explicit links, and title/description terms.
 * It is a suggestion surface, not a retrieval engine; results never claim to
 * be semantic neighbours.
 */
import type { Entity } from './types'

/** Weight for sharing an alias — the strongest signal that two notes are the same subject. */
const ALIAS_WEIGHT = 5
/** Weight for sharing a tag. */
const TAG_WEIGHT = 3
/** Weight for an existing link in either direction. */
const LINK_WEIGHT = 3
/** Weight per shared title/description term. */
const TERM_WEIGHT = 1
/** How many suggestions the inspector shows. */
export const RELATED_LIMIT = 4

/** Words too common to indicate a relationship. */
const RELATED_STOPWORDS = new Set([
  'a', 'about', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has',
  'have', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the',
  'their', 'this', 'to', 'was', 'were', 'with',
])

/** Lowercased, deduplicated comparison terms for one entity. */
const termsOf = (entity: Entity): Set<string> =>
  new Set(
    `${entity.name} ${entity.description}`
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((term) => term.length > 2 && !RELATED_STOPWORDS.has(term)),
  )

const normalize = (values: readonly string[]): Set<string> =>
  new Set(values.map((value) => value.trim().toLowerCase()).filter((value) => value !== ''))

/** Number of shared members between two sets. */
const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  let shared = 0
  for (const value of a) {
    if (b.has(value)) shared += 1
  }
  return shared
}

/** Reason codes a suggestion matched on; the inspector maps them to copy. */
export type RelatedReason = 'alias' | 'tag' | 'linked' | 'wording'

/** A suggestion the inspector can render. */
export interface RelatedEntity {
  entity: Entity
  score: number
  /** Matching signals, strongest first; the view owns the localized labels. */
  reasons: RelatedReason[]
}

const linkedIds = (entity: Entity): Set<string> =>
  new Set([...entity.links.map((link) => link.targetId)])

/**
 * Ranks the corpus against one entity. Self, dangling link targets, and
 * entities with no signal at all are excluded, so an unrelated note never
 * appears as "related" with a zero score.
 */
export const findRelatedEntities = (
  entity: Entity,
  entities: readonly Entity[],
  limit: number = RELATED_LIMIT,
): RelatedEntity[] => {
  const aliases = normalize(entity.aliases ?? [])
  const tags = normalize(entity.tags)
  const terms = termsOf(entity)
  const links = linkedIds(entity)
  const scored: RelatedEntity[] = []

  for (const candidate of entities) {
    if (candidate.id === entity.id) continue
    let score = 0
    const reasons: RelatedReason[] = []

    if (overlap(aliases, normalize(candidate.aliases ?? [])) > 0) {
      score += ALIAS_WEIGHT
      reasons.push('alias')
    }
    if (overlap(tags, normalize(candidate.tags)) > 0) {
      score += TAG_WEIGHT
      reasons.push('tag')
    }
    if (links.has(candidate.id) || linkedIds(candidate).has(entity.id)) {
      score += LINK_WEIGHT
      reasons.push('linked')
    }
    const sharedTerms = overlap(terms, termsOf(candidate))
    if (sharedTerms > 0) {
      score += sharedTerms * TERM_WEIGHT
      reasons.push('wording')
    }

    if (score > 0) scored.push({ entity: candidate, score, reasons })
  }

  return scored
    .sort((a, b) => b.score - a.score || a.entity.name.localeCompare(b.entity.name))
    .slice(0, limit)
}
