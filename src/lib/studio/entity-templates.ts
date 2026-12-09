/**
 * Built-in entity templates (Plan 242 Wave 1).
 *
 * A template is a starting point, never a source of truth: applying one fills
 * only the draft fields the user has left empty, so it can never overwrite
 * something already typed into the editor. Presets live in code rather than
 * the persisted envelope, so adding or renaming one needs no migration.
 */
import type { CustomTypeDef } from './custom-types'
import type { AnyEntityType } from './types'

/** A selectable starting point for a new entity. */
export interface EntityTemplatePreset {
  id: string
  label: string
  hint: string
  description: string
  body: string
  tags: string[]
  type: AnyEntityType
}

/** The draft fields a template can fill. */
export interface TemplateDraft {
  description: string
  content: string
  tags: string[]
  type: AnyEntityType
}

/** Applying a template must never change an existing entity's type. */
export interface ApplyTemplateOptions {
  applyType?: boolean
}

/** Built-in templates shown in the editor's template picker. */
export const ENTITY_TEMPLATE_PRESETS: readonly EntityTemplatePreset[] = [
  {
    id: 'research-note',
    label: 'Research note',
    hint: 'Source, claim, evidence, open questions',
    description: 'What the source says, how strong the evidence is, and what it changes.',
    body: '## Source\n\n## Claim\n\n## Evidence\n\n## Open questions\n',
    tags: ['research'],
    type: 'note',
  },
  {
    id: 'meeting-note',
    label: 'Meeting note',
    hint: 'Attendees, decisions, actions',
    description: 'What was decided, who owns it, and what happens next.',
    body: '## Attendees\n\n## Decisions\n\n## Actions\n\n## Follow-ups\n',
    tags: ['meeting'],
    type: 'note',
  },
  {
    id: 'decision-record',
    label: 'Decision record',
    hint: 'Context, decision, consequences',
    description: 'Why this choice was made and what it commits us to.',
    body: '## Context\n\n## Decision\n\n## Consequences\n\n## Alternatives considered\n',
    tags: ['decision'],
    type: 'note',
  },
  {
    id: 'project-brief',
    label: 'Project brief',
    hint: 'Goal, scope, milestones, risks',
    description: 'The smallest statement of what this project is for.',
    body: '## Goal\n\n## Scope\n\n## Milestones\n\n## Risks\n',
    tags: ['project'],
    type: 'project',
  },
] as const

const isBlank = (value: string): boolean => value.trim() === ''

const mergeTags = (current: string[], additions: string[]): string[] => {
  const merged = [...current]
  for (const tag of additions) {
    if (!merged.some((existing) => existing.toLowerCase() === tag.toLowerCase())) merged.push(tag)
  }
  return merged
}

/**
 * Builds a starter template scaffolded from a custom type's fields: one
 * `## <label>` section per field, so a new entity of that type opens with
 * its structured slots visible in the body. Returns null when the type
 * defines no fields — there is nothing to scaffold.
 */
export const buildCustomTypeTemplate = (def: CustomTypeDef): EntityTemplatePreset | null => {
  if (def.fields.length === 0) return null
  return {
    id: `custom-${def.id}`,
    label: def.label,
    hint: `Scaffolded from the ${def.label} fields`,
    description: `New ${def.label}`,
    body: def.fields.map((field) => `## ${field.label}\n`).join('\n'),
    tags: [],
    type: def.id,
  }
}

/** Fills only empty draft fields; existing content always wins. */
export const applyTemplateToDraft = (
  draft: TemplateDraft,
  preset: EntityTemplatePreset,
  options: ApplyTemplateOptions = {},
): TemplateDraft => ({
  description: isBlank(draft.description) ? preset.description : draft.description,
  content: isBlank(draft.content) ? preset.body : draft.content,
  tags: mergeTags(draft.tags, preset.tags),
  type: options.applyType === true ? preset.type : draft.type,
})
