/**
 * Row label for an unfinished draft (#1340), shared by the Home section and
 * the command palette so both surfaces name a draft identically.
 */
import type { EditorDraft } from '@/lib/editor'
import { translate as homeT } from '@/lib/i18n/messages/home'

/** Longest preview string shown for an untitled draft. */
const DRAFT_PREVIEW_MAX_CHARS = 80

/** First non-blank line of the draft body, or '' when the body is blank. */
const firstContentLine = (content: string): string =>
  content.split('\n').map((line) => line.trim()).find(Boolean) ?? ''

/**
 * Title when the draft has one, otherwise a short preview of its body or
 * description; a localized fallback covers a draft with no previewable text.
 */
export const draftDisplayLabel = (draft: EditorDraft): string => {
  const name = draft.name.trim()
  if (name) return name
  const source = firstContentLine(draft.content) || draft.description.trim()
  if (!source) return homeT('home.drafts.untitled')
  return source.length > DRAFT_PREVIEW_MAX_CHARS
    ? `${source.slice(0, DRAFT_PREVIEW_MAX_CHARS)}…`
    : source
}
