import { describe, it, expect } from 'vitest'
import { useStudioStore } from './store'
import { installStoreCoverageHooks } from './store-coverage-support'
import { DAILY_NOTE_TAG, dailyNoteId, dailyNoteTitle } from './daily-notes'

installStoreCoverageHooks()

const MORNING = new Date('2026-12-06T09:00:00.000Z')
const EVENING = new Date('2026-12-06T21:00:00.000Z')

describe('openDailyNote', () => {
  it('creates the day note, then reopens it without duplicating', () => {
    const { openDailyNote } = useStudioStore.getState()
    openDailyNote(MORNING)
    openDailyNote(EVENING)

    const state = useStudioStore.getState()
    const id = dailyNoteId(MORNING)
    const notes = state.entities.filter((entity) => entity.id === id)
    expect(notes).toHaveLength(1)
    expect(notes[0]?.name).toBe(dailyNoteTitle(MORNING))
    expect(notes[0]?.tags).toContain(DAILY_NOTE_TAG)
    expect(notes[0]?.content).toContain('## Notes')
  })

  it('opens the note in the editor and selects it', () => {
    useStudioStore.getState().openDailyNote(MORNING)
    const state = useStudioStore.getState()
    expect(state.currentView).toBe('editor')
    expect(state.editingEntityId).toBe(dailyNoteId(MORNING))
    expect(state.selectedEntityId).toBe(dailyNoteId(MORNING))
  })

  it('reopens existing content instead of replacing it', () => {
    const id = dailyNoteId(MORNING)
    useStudioStore.getState().openDailyNote(MORNING)
    useStudioStore.getState().commitEntities([
      {
        ...useStudioStore.getState().entities.find((entity) => entity.id === id)!,
        content: 'Typed this morning',
      },
    ])

    useStudioStore.getState().openDailyNote(EVENING)
    const note = useStudioStore.getState().entities.find((entity) => entity.id === id)
    expect(note?.content).toBe('Typed this morning')
  })
})
