/**
 * User-defined entity types (Plan 242 Wave 3, slice 1).
 *
 * A custom type is a label and a colour tone, persisted with the corpus. It
 * deliberately does not carry Tailwind classes or icons from user input: the
 * stored shape is enum-constrained and mapped to existing theme tokens, so
 * persisted data can never inject markup or reference a class the stylesheet
 * does not define.
 */
import { z } from 'zod'
import type { EntityTypeDef } from './entity-types'

/** Colour tones a custom type may use; each maps onto an existing theme token. */
export const CUSTOM_TYPE_TONES = ['saffron', 'sky', 'clay', 'sage'] as const

/** A tone token id. */
export type CustomTypeTone = (typeof CUSTOM_TYPE_TONES)[number]

/** Most custom types one library may define. */
export const MAX_CUSTOM_TYPES = 12

/**
 * Derived type/field ids must start with a lowercase letter: `customTypeId`
 * keeps digits (so `2024` becomes `2024`), but the persisted schemas reject
 * ids that do not match. Creators validate against this before storing, so a
 * label can never produce a type that the next reload drops.
 */
export const CUSTOM_TYPE_ID_PATTERN = /^[a-z][a-z0-9-]*$/

/** Longest accepted type label. */
export const MAX_CUSTOM_TYPE_LABEL = 40

/** Field kinds a custom type may declare; values are always stored as strings. */
export const CUSTOM_FIELD_KINDS = ['text', 'number', 'date', 'url'] as const

/** A declared field kind. */
export type CustomFieldKind = (typeof CUSTOM_FIELD_KINDS)[number]

/** Most fields one custom type may declare. */
export const MAX_CUSTOM_TYPE_FIELDS = 10

/** Longest accepted field label. */
export const MAX_CUSTOM_TYPE_FIELD_LABEL = 40

/** Most property entries one entity may carry. */
export const MAX_ENTITY_PROPERTIES = 32

/** Longest accepted property value. */
export const MAX_ENTITY_PROPERTY_VALUE = 500

/** Built-in type ids, which a custom definition may never shadow. */
const BUILT_IN_IDS = new Set(['note', 'concept', 'person', 'project'])

/** Zod schema for one declared custom-type field. */
export const CustomTypeFieldSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9-]*$/, 'Field ids use lowercase letters, digits, and dashes'),
  label: z.string().min(1).max(MAX_CUSTOM_TYPE_FIELD_LABEL),
  kind: z.enum(CUSTOM_FIELD_KINDS),
})

/** A declared field on a custom type. */
export type CustomTypeField = z.infer<typeof CustomTypeFieldSchema>

/** Zod schema for a persisted custom type definition. */
export const CustomTypeDefSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9-]*$/, 'Type ids use lowercase letters, digits, and dashes'),
  label: z.string().min(1).max(MAX_CUSTOM_TYPE_LABEL),
  tone: z.enum(CUSTOM_TYPE_TONES),
  /** Declared fields; defaulted so envelopes written before Slice 2 hydrate. */
  fields: z.array(CustomTypeFieldSchema).max(MAX_CUSTOM_TYPE_FIELDS).optional().default([]),
  /** Creation time (ISO); absent on older data. Used by cross-tab delete arbitration. */
  createdAt: z.string().optional(),
})

/** A persisted custom entity type. */
export type CustomTypeDef = z.infer<typeof CustomTypeDefSchema>

/** Visual metadata per tone, matching the built-in badge treatment. */
const TONE_META: Record<
  CustomTypeTone,
  { color: string; bg: string; text: string; dot: string }
> = {
  saffron: { color: 'saffron', bg: 'bg-saffron/15', text: 'text-saffron-deep', dot: 'bg-saffron' },
  sky: { color: 'sky', bg: 'bg-sky/15', text: 'text-sky-deep', dot: 'bg-sky' },
  clay: { color: 'clay', bg: 'bg-clay/15', text: 'text-clay-deep', dot: 'bg-clay' },
  sage: { color: 'sage', bg: 'bg-sage/15', text: 'text-sage-deep', dot: 'bg-sage' },
}

/** Turns a stored definition into the registry's visual definition. */
export const toEntityTypeDef = (def: CustomTypeDef): EntityTypeDef => ({
  id: def.id,
  label: def.label,
  ...TONE_META[def.tone],
})

/** Derives a stable, readable id from a label. */
export const customTypeId = (label: string): string =>
  label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

/** Derives a stable field id from a label (same slug rules as type ids). */
export const customTypeFieldId = (label: string): string => customTypeId(label)

/** Validates and normalizes a field list, dropping invalid or duplicate ids. */
export const sanitizeCustomTypeFields = (value: unknown): CustomTypeField[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: CustomTypeField[] = []
  for (const entry of value) {
    const parsed = CustomTypeFieldSchema.safeParse(entry)
    if (!parsed.success) continue
    const { id, label, kind } = parsed.data
    if (seen.has(id)) continue
    seen.add(id)
    result.push({ id, label: label.trim(), kind })
    if (result.length === MAX_CUSTOM_TYPE_FIELDS) break
  }
  return result
}

/**
 * Validates and normalizes a stored definition list, dropping invalid or
 * duplicate entries. Used at the hydration boundary, where the stored array is
 * hostile input, and by tests that need the same rules.
 */
export const sanitizeCustomTypes = (value: unknown): CustomTypeDef[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: CustomTypeDef[] = []
  for (const entry of value) {
    // Fields are hostile input too: one bad field must not drop the whole
    // type, so pre-sanitize the list before the strict schema parse.
    const candidate =
      typeof entry === 'object' && entry !== null && 'fields' in entry
        ? { ...(entry as Record<string, unknown>), fields: sanitizeCustomTypeFields((entry as { fields?: unknown }).fields) }
        : entry
    const parsed = CustomTypeDefSchema.safeParse(candidate)
    if (!parsed.success) continue
    const { id, label, tone, fields, createdAt } = parsed.data
    if (BUILT_IN_IDS.has(id) || seen.has(id)) continue
    seen.add(id)
    result.push({
      id,
      label: label.trim(),
      tone,
      fields: sanitizeCustomTypeFields(fields),
      ...(createdAt !== undefined ? { createdAt } : {}),
    })
    if (result.length === MAX_CUSTOM_TYPES) break
  }
  return result
}

/** Validates and normalizes entity property maps (string keys to short strings). */
export const sanitizeEntityProperties = (value: unknown): Record<string, string> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const result: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (key === '' || key.length > 64 || typeof raw !== 'string') continue
    const trimmed = raw.slice(0, MAX_ENTITY_PROPERTY_VALUE)
    if (trimmed === '') continue
    result[key] = trimmed
    if (Object.keys(result).length >= MAX_ENTITY_PROPERTIES) break
  }
  return result
}
