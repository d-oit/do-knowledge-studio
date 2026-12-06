import { describe, it, expect } from 'vitest'
import {
  ENTITY_TEMPLATE_PRESETS,
  applyTemplateToDraft,
  type TemplateDraft,
} from './entity-templates'

const research = ENTITY_TEMPLATE_PRESETS.find((preset) => preset.id === 'research-note')
if (research === undefined) throw new Error('research-note preset missing')

const blankDraft: TemplateDraft = {
  description: '',
  content: '   ',
  tags: [],
  type: 'note',
}

describe('entity templates', () => {
  it('fills blank fields', () => {
    const next = applyTemplateToDraft(blankDraft, research)
    expect(next.description).toBe(research.description)
    expect(next.content).toBe(research.body)
    expect(next.tags).toEqual(research.tags)
  })

  it('never overwrites content or description the user already wrote', () => {
    const draft: TemplateDraft = {
      description: 'My own summary',
      content: 'Draft in progress',
      tags: ['research'],
      type: 'note',
    }
    const next = applyTemplateToDraft(draft, research)
    expect(next.description).toBe('My own summary')
    expect(next.content).toBe('Draft in progress')
  })

  it('merges tags case-insensitively without duplicating', () => {
    const next = applyTemplateToDraft({ ...blankDraft, tags: ['Research'] }, research)
    expect(next.tags).toEqual(['Research'])
  })

  it('leaves the entity type alone unless the caller opts in', () => {
    const draft: TemplateDraft = { ...blankDraft, type: 'concept' }
    expect(applyTemplateToDraft(draft, research).type).toBe('concept')
    expect(applyTemplateToDraft(draft, research, { applyType: true }).type).toBe('note')
  })

  it('exposes a project preset that switches a new draft to project type', () => {
    const project = ENTITY_TEMPLATE_PRESETS.find((preset) => preset.id === 'project-brief')
    if (project === undefined) throw new Error('project-brief preset missing')
    const next = applyTemplateToDraft(
      { ...blankDraft, type: 'note' },
      project,
      { applyType: true },
    )
    expect(next.type).toBe('project')
    expect(next.content).toContain('## Goal')
  })
})
