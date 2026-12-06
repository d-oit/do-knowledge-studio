/**
 * Daily-note slice (Plan 242 Wave 1).
 *
 * Owns the get-or-create path for today's note. The identity is deterministic
 * (`daily-YYYY-MM-DD`), so opening the same day again reuses one entity
 * instead of creating a second note.
 */
import {
  DAILY_NOTE_BODY,
  DAILY_NOTE_TAG,
  dailyNoteId,
  dailyNoteTitle,
} from '../daily-notes'
import type { Entity } from '../types'
import type { StudioState } from '../store-types'
import type { StudioSlice } from './slice-types'

/** Keys owned by the daily-note slice. */
export type DailySlice = Pick<StudioState, 'openDailyNote'>

/** Builds the note for a calendar day. */
const buildDailyNote = (now: Date): Entity => {
  const timestamp = now.toISOString()
  return {
    id: dailyNoteId(now),
    name: dailyNoteTitle(now),
    type: 'note',
    description: '',
    content: DAILY_NOTE_BODY,
    tags: [DAILY_NOTE_TAG],
    createdAt: timestamp,
    updatedAt: timestamp,
    links: [],
  }
}

/** Builds the daily-note slice of the studio store. */
export const createDailySlice: StudioSlice<DailySlice> = (set, get) => ({
  openDailyNote: (now = new Date()) => {
    const id = dailyNoteId(now)
    const existing = get().entities.find((entity) => entity.id === id)
    if (existing === undefined) {
      // The commit path records history and a revision, so an accidental daily
      // note can be undone like any other creation.
      get().commitEntities([buildDailyNote(now)])
    }
    set({ editingEntityId: id, selectedEntityId: id, currentView: 'editor' })
  },
})
