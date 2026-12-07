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

/** Longest accepted type label. */
export const MAX_CUSTOM_TYPE_LABEL = 40

/** Built-in type ids, which a custom definition may never shadow. */
const BUILT_IN_IDS = new Set(['note', 'concept', 'person', 'project'])

/** Zod schema for a persisted custom type definition. */
export const CustomTypeDefSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9-]*$/, 'Type ids use lowercase letters, digits, and dashes'),
  label: z.string().min(1).max(MAX_CUSTOM_TYPE_LABEL),
  tone: z.enum(CUSTOM_TYPE_TONES),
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
    const parsed = CustomTypeDefSchema.safeParse(entry)
    if (!parsed.success) continue
    const { id, label, tone } = parsed.data
    if (BUILT_IN_IDS.has(id) || seen.has(id)) continue
    seen.add(id)
    result.push({ id, label: label.trim(), tone })
    if (result.length === MAX_CUSTOM_TYPES) break
  }
  return result
}
