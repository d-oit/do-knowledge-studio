import type { LucideIcon } from 'lucide-react'
import { z } from 'zod'
import { ENTITY_TYPE_META, type AnyEntityType, type EntityType } from './types'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for entity-type registry logs. */
const log = logger.child({ area: 'entity-types' })

/** Visual metadata for an entity type (label + Tailwind token classes). */
export interface EntityTypeMeta {
  label: string
  color: string
  bg: string
  text: string
  dot: string
  icon?: LucideIcon
}

/** A registered entity type definition: metadata plus a stable string id. */
export interface EntityTypeDef extends EntityTypeMeta {
  id: string
}

/**
 * Reserved type ids that are query filter sentinels, never stored entity
 * types — registration rejects them so every registered id is hydratable
 * (mirrors `StoredEntityTypeSchema` in ./schema).
 */
const RESERVED_TYPE_IDS: ReadonlySet<string> = new Set(['all'])

/**
 * `$$typeof` tags that denote a component *type* — a `forwardRef` (what Lucide
 * icons are) or a `memo` wrapper. A React *element* (`createElement(Map)`) is
 * also `$$typeof`-tagged, but it is an already-instantiated element, not an
 * icon component, so it must not pass validation.
 */
const REACT_COMPONENT_TAGS: ReadonlySet<symbol> = new Set([
  Symbol.for('react.forward_ref'),
  Symbol.for('react.memo'),
])

/**
 * Accepts a component type: a plain function, or a `$$typeof`-tagged
 * component wrapper. Keeps Zod 4's `z.custom` from accepting `{}`, arbitrary
 * objects, or React elements that cannot be rendered as `icon`.
 */
const isReactComponentValue = (value: unknown): boolean => {
  if (typeof value === 'function') return true
  if (typeof value !== 'object' || value === null) return false
  const tag = (value as { $$typeof?: unknown }).$$typeof
  return typeof tag === 'symbol' && REACT_COMPONENT_TAGS.has(tag)
}

/**
 * Zod schema for plugin-supplied type definitions. Mirrors the persisted
 * `AnyEntityTypeSchema` constraints (non-blank, ≤ 64 chars) so an id that
 * passes registration is always accepted by hydration validation.
 */
const EntityTypeDefSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .refine((s) => s.trim().length > 0, {
      message: 'Entity type id must be a non-blank string',
    })
    .refine((s) => !RESERVED_TYPE_IDS.has(s), {
      message: `Entity type id cannot be a reserved filter sentinel: ${Array.from(RESERVED_TYPE_IDS).join(', ')}`,
    }),
  label: z.string().min(1).max(64).refine((s) => s.trim().length > 0, {
    message: 'Entity type label must be a non-blank string',
  }),
  color: z.string(),
  bg: z.string(),
  text: z.string(),
  dot: z.string(),
  icon: z.custom<LucideIcon>(isReactComponentValue).optional(),
})

/** Neutral fallback styling for unregistered/unknown type strings. */
const NEUTRAL_META: Omit<EntityTypeMeta, 'label' | 'icon'> = {
  color: 'muted',
  bg: 'bg-muted',
  text: 'text-ink-soft',
  dot: 'bg-ink-mute',
}

/**
 * Plugin-registered custom type definitions, keyed by id (insertion order).
 * This module intentionally stays icon-library-agnostic: custom defs MAY
 * carry an optional icon; built-in icons are owned by the renderer
 * (`entity-type-icon.tsx`), which maps builtins and falls back to a neutral
 * icon for everything else.
 */
const customTypeDefs = new Map<string, EntityTypeDef>()

/** Built-in defs derived from {@link ENTITY_TYPE_META} (no icon — see above). */
const builtinTypeDefs: EntityTypeDef[] = (Object.keys(ENTITY_TYPE_META) as EntityType[]).map(
  (id) => ({ id, ...ENTITY_TYPE_META[id] }),
)

/**
 * Registers a custom entity type at runtime. Idempotent by id: registering
 * the same id again replaces the previous definition (single entry, no
 * duplicates). Built-in ids cannot be overridden — the call is rejected with
 * a logger error. Throws if the definition fails the {@link EntityTypeDefSchema}
 * validation (plugin API misuse should fail loudly).
 *
 * @example
 * registerEntityType({
 *   id: 'roadmap',
 *   label: 'Roadmap',
 *   color: 'saffron',
 *   bg: 'bg-saffron/15',
 *   text: 'text-saffron-deep',
 *   dot: 'bg-saffron',
 *   icon: Map,
 * })
 */
export const registerEntityType = (def: EntityTypeDef): void => {
  const parsed = EntityTypeDefSchema.safeParse(def)
  if (!parsed.success) {
    throw new TypeError(`Invalid entity type definition: ${parsed.error.message}`)
  }
  const { id } = parsed.data
  if (Object.prototype.hasOwnProperty.call(ENTITY_TYPE_META, id)) {
    log.error('Cannot register built-in entity type', { id })
    return
  }
  customTypeDefs.set(id, { ...parsed.data })
}

/** Lists all known type definitions: built-ins (canonical order) then custom
 * registrations. Each def is a fresh shallow copy so callers may mutate the
 * result without corrupting the cached registry. */
export const getEntityTypeDefs = (): EntityTypeDef[] => [
  ...builtinTypeDefs.map((def) => ({ ...def })),
  ...Array.from(customTypeDefs.values()).map((def) => ({ ...def })),
]

/**
 * Resolves visual metadata for any type string, never throwing:
 * custom registry → built-in meta → warm muted default (label falls back to
 * the raw type string, so unknown types stay readable).
 */
export const getEntityTypeMeta = (type: string): EntityTypeMeta => {
  const custom = customTypeDefs.get(type)
  if (custom) return custom
  const builtin = Object.prototype.hasOwnProperty.call(ENTITY_TYPE_META, type)
    ? ENTITY_TYPE_META[type as EntityType]
    : undefined
  if (builtin) return builtin
  return { ...NEUTRAL_META, label: type }
}

/** Clears all registered custom types (test helper). */
export const resetCustomEntityTypes = (): void => {
  customTypeDefs.clear()
}

/** Ids this module last registered from the persisted list. */
const persistedTypeIds = new Set<string>()

/** Type-filter option for the library and timeline views. */
export interface TypeFilterOption {
  id: AnyEntityType | 'all'
  label: string
}

/**
 * Filter options for the library and timeline views: "All", the four
 * built-ins with their plural labels, then custom types in definition order
 * (singular labels — no naive pluralization). Both views share this list so
 * a filter set in one view still applies in the other.
 */
export const listTypeFilterOptions = (
  custom: readonly { id: string; label: string }[],
): TypeFilterOption[] => [
  { id: 'all', label: 'All' },
  { id: 'note', label: 'Notes' },
  { id: 'concept', label: 'Concepts' },
  { id: 'person', label: 'People' },
  { id: 'project', label: 'Projects' },
  ...custom.map((def) => ({ id: def.id, label: def.label })),
]

/**
 * Reconciles the runtime registry with the persisted custom types: registers
 * each stored definition and unregisters ids that are no longer stored, so a
 * deleted type stops appearing in the picker. Plugin registrations made through
 * {@link registerEntityType} are left alone.
 */
export const syncCustomEntityTypes = (defs: readonly EntityTypeDef[]): void => {
  const nextIds = new Set(defs.map((def) => def.id))
  for (const id of persistedTypeIds) {
    if (!nextIds.has(id)) customTypeDefs.delete(id)
  }
  persistedTypeIds.clear()
  for (const def of defs) {
    registerEntityType(def)
    persistedTypeIds.add(def.id)
  }
}