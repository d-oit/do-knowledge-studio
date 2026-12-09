/** Discriminated union of entity categories (built-in types only). */
export type EntityType = 'note' | 'concept' | 'person' | 'project'

/**
 * Runtime entity type: the built-in union plus any string id registered via
 * the entity-type plugin registry (`src/lib/studio/entity-types.ts`). The
 * narrow {@link EntityType} union stays authoritative for persisted-data
 * compatibility and exhaustive switches over built-ins.
 */
export type AnyEntityType = EntityType | (string & {})

/** Verification lifecycle of a claim. */
export type VerificationStatus = 'unverified' | 'verified' | 'disputed'

/** All navigable view identifiers, shared with the persisted-envelope schema. */
export const VIEW_IDS = [
  'home',
  'editor',
  'library',
  'graph',
  'mindmap',
  'timeline',
  'chat',
  'ai',
  'triz',
  'export',
  'sync',
  'settings',
] as const

/** All navigable view identifiers. */
export type ViewId = (typeof VIEW_IDS)[number]

/** Core knowledge entity representing a note, concept, person, or project. */
export interface Entity {
  id: string
  name: string
  type: AnyEntityType
  description: string
  content: string
  sourceUrl?: string
  tags: string[]
  aliases?: string[]
  /** Structured values keyed by custom-type field id (Plan 244 Slice 2). */
  properties?: Record<string, string>
  createdAt: string
  updatedAt: string
  links: { targetId: string; relation: string }[]
}

/** Verifiable assertion linked to an entity. */
export interface Claim {
  id: string
  entityId: string
  statement: string
  evidence?: string
  confidence: number
  verification: VerificationStatus
  source?: string
  createdAt?: string
  updatedAt?: string
  version?: number
  editHistory?: { statement: string; editedAt: string }[]
  /** When the claim was last explicitly reviewed, if ever. */
  lastReviewedAt?: string
  /** Consecutive successful verifications, driving the review interval. */
  consecutiveVerifications?: number
}

/** Single message in the AI chat conversation. */
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations?: { entityId: string; entityName: string; snippet: string }[]
  timestamp: string
}

/** Visual node in the knowledge graph renderer. */
export interface GraphNode {
  id: string
  label: string
  type: AnyEntityType
  x: number
  y: number
}

/** Directed edge connecting two nodes in the knowledge graph. */
export interface GraphEdge {
  id: string
  source: string
  target: string
  relation: string
}

/** UI metadata (colors, labels) keyed by entity type. */
export const ENTITY_TYPE_META: Record<
  EntityType,
  { label: string; color: string; bg: string; text: string; dot: string }
> = {
  note: {
    label: 'Note',
    color: 'sky',
    bg: 'bg-sky/15',
    text: 'text-sky-deep',
    dot: 'bg-sky',
  },
  concept: {
    label: 'Concept',
    color: 'saffron',
    bg: 'bg-saffron/15',
    text: 'text-saffron-deep',
    dot: 'bg-saffron',
  },
  person: {
    label: 'Person',
    color: 'clay',
    bg: 'bg-clay/15',
    text: 'text-clay-deep',
    dot: 'bg-clay',
  },
  project: {
    label: 'Project',
    color: 'sage',
    bg: 'bg-sage/15',
    text: 'text-sage-deep',
    dot: 'bg-sage',
  },
}