'use client'

/**
 * Editor draft persistence (#1336).
 *
 * Extracted from `editor-hooks.tsx` so the debounced writer, the pristine
 * baseline and the unmount flush can be reasoned about (and tested) on their
 * own. Contracts:
 *
 * - A pristine editor never writes. Every field is compared against a
 *   baseline of what storage already reflects — the loaded draft, the stored
 *   entity, or the values a commit just wrote through — so mounting, binding
 *   a created note, or closing an untouched editor writes nothing.
 * - The unmount flush is registered once with an empty dependency list and
 *   reads the latest values through refs, so a keystroke can never re-arm it
 *   and flush only genuinely pending edits.
 * - A discarded or committed draft cannot be resurrected by the outgoing
 *   flush: the caller invalidates the draft id with `forgetDraft` before
 *   removing it.
 * - Encrypted workspaces never receive a draft write and report a distinct
 *   `session-only` status instead of pretending the draft was saved.
 * - A resume selection from Home or the command palette (#1340) is adopted
 *   with its ORIGINAL storage id: autosave and the commit flow keep
 *   addressing the same record, so saving or discarding removes exactly the
 *   draft the user resumed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AnyEntityType, Entity } from '@/lib/studio/types'
import { CURRENT_DRAFT_VERSION, generateDraftId, loadDraft, saveDraft, type EditorDraft } from '@/lib/editor'

/** Milliseconds to debounce draft auto-save writes to localStorage. */
export const DRAFT_DEBOUNCE_MS = 500

/** Draft persistence states surfaced in the editor status region. */
export type EditorDraftStatus = 'saved' | 'session-only' | 'error' | null

/** Every editor form field a draft carries, as one comparable snapshot. */
export interface EditorFieldValues {
  name: string
  content: string
  description: string
  type: AnyEntityType
  sourceUrl: string
  tags: string[]
  aliases: string[]
  properties: Record<string, string>
}

interface UseEditorDraftParams {
  editing: Entity | null
  name: string
  content: string
  description: string
  type: AnyEntityType
  sourceUrl: string
  tags: string[]
  aliases: string[]
  properties: Record<string, string>
  setName: (name: string) => void
  setContent: (content: string) => void
  setDescription: (desc: string) => void
  setType: (type: AnyEntityType) => void
  setSourceUrl: (url: string) => void
  setTags: (tags: string[]) => void
  setAliases: (aliases: string[]) => void
  setProperties: (properties: Record<string, string>) => void
  /** One-shot resume selection (#1340); null when no resume was requested. */
  resumeDraft: EditorDraft | null
  /** Consumes the one-shot once the editor has adopted the draft. */
  onResumeConsumed: () => void
}

/** Field-level equality: scalars directly, collections structurally. */
export const valuesEqual = (a: EditorFieldValues, b: EditorFieldValues): boolean =>
  a.name === b.name &&
  a.content === b.content &&
  a.description === b.description &&
  a.type === b.type &&
  a.sourceUrl === b.sourceUrl &&
  JSON.stringify(a.tags) === JSON.stringify(b.tags) &&
  JSON.stringify(a.aliases) === JSON.stringify(b.aliases) &&
  JSON.stringify(a.properties) === JSON.stringify(b.properties)

/** Baseline captured from the stored entity when no draft exists yet. */
export const baselineFromEntity = (entity: Entity): EditorFieldValues => ({
  name: entity.name,
  content: entity.content,
  description: entity.description,
  type: entity.type,
  sourceUrl: entity.sourceUrl || '',
  tags: entity.tags,
  aliases: entity.aliases ?? [],
  properties: entity.properties ?? {},
})

/** Builds a draft record from the current field values. */
const buildDraft = (draftId: string, editing: Entity | null, values: EditorFieldValues): EditorDraft => ({
  id: draftId,
  entityId: editing?.id || null,
  name: values.name,
  content: values.content,
  description: values.description,
  type: values.type,
  sourceUrl: values.sourceUrl,
  tags: values.tags,
  aliases: values.aliases,
  properties: values.properties,
  createdAt: editing?.createdAt || new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  version: CURRENT_DRAFT_VERSION,
})

/** Baseline captured from a restored draft: storage already holds it. */
const baselineFromDraft = (draft: EditorDraft): EditorFieldValues => ({
  name: draft.name,
  content: draft.content,
  description: draft.description,
  type: draft.type as AnyEntityType,
  sourceUrl: draft.sourceUrl,
  tags: draft.tags,
  aliases: draft.aliases ?? [],
  properties: draft.properties ?? {},
})

/** Auto-saves editor drafts to localStorage with debounced persistence. */
export const useEditorDraft = ({
  editing,
  name,
  content,
  description,
  type,
  sourceUrl,
  tags,
  aliases,
  properties,
  resumeDraft,
  onResumeConsumed,
  setName,
  setContent,
  setDescription,
  setType,
  setSourceUrl,
  setTags,
  setAliases,
  setProperties,
}: UseEditorDraftParams) => {
  const draftIdRef = useRef('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [draftStatus, setDraftStatus] = useState<EditorDraftStatus>(null)
  // Values storage already reflects: writes happen only past this point.
  const savedBaselineRef = useRef<EditorFieldValues | null>(null)
  // Latest committed values, read by the dependency-free unmount flush.
  const latestRef = useRef<{ values: EditorFieldValues; editing: Entity | null } | null>(null)
  // Resume selection mirror: the initialization effect must not list the
  // selection in its dependencies (that would re-run it after consumption),
  // so it reads the latest value through this ref instead.
  const resumeRef = useRef<EditorDraft | null>(null)

  const currentValues: EditorFieldValues = { name, content, description, type, sourceUrl, tags, aliases, properties }

  // Latest-value ref pattern: refreshed after every commit, so the unmount
  // flush reads current fields without depending on them.
  useEffect(() => {
    latestRef.current = { values: currentValues, editing }
    resumeRef.current = resumeDraft
  })

  /**
   * Adopts a resumed draft (#1340): keeps the draft's original storage id so
   * autosave, the unmount flush, and the commit flow's forget-before-remove
   * keep addressing the record the user actually resumed; initializes every
   * field and the pristine baseline from the record before autosave arms; and
   * consumes the one-shot selection. Any pending tail of the outgoing editor
   * first flushes into ITS OWN draft — the same keep-draft semantics the
   * unmount flush gives a mid-edit switch (#1336).
   */
  const adoptResumeDraft = useCallback((draft: EditorDraft) => {
    const outgoingId = draftIdRef.current
    const outgoingBaseline = savedBaselineRef.current
    const outgoingLatest = latestRef.current
    // Same id means this draft is already adopted (StrictMode re-run or a
    // repeated selection): its pending tail belongs to it, never rewrite it.
    if (
      outgoingId &&
      outgoingBaseline &&
      outgoingLatest &&
      outgoingId !== draft.id &&
      !valuesEqual(outgoingLatest.values, outgoingBaseline)
    ) {
      saveDraft(buildDraft(outgoingId, outgoingLatest.editing, outgoingLatest.values))
    }
    draftIdRef.current = draft.id
    savedBaselineRef.current = baselineFromDraft(draft)
    // The unmount flush reads this ref, not the props: StrictMode's immediate
    // unmount (dev) — or any flush before the next render — must see the
    // adopted values, or it would rewrite the record with the pre-adoption
    // blanks and wipe the resumed draft (#1340).
    latestRef.current = {
      values: baselineFromDraft(draft),
      editing: latestRef.current?.editing ?? null,
    }
    setName(draft.name)
    setContent(draft.content)
    setDescription(draft.description)
    setType(draft.type as AnyEntityType)
    setSourceUrl(draft.sourceUrl)
    setTags(draft.tags)
    setAliases(draft.aliases ?? [])
    setProperties(draft.properties ?? {})
    setDraftStatus('saved')
    onResumeConsumed()
  }, [setName, setContent, setDescription, setType, setSourceUrl, setTags, setAliases, setProperties, onResumeConsumed])

  // Initialize the draft id on mount and on an entity switch; restores a
  // stored draft once per entity, never on field changes.
  useEffect(() => {
    // A resume raised before this editor mounted (Home row, palette while
    // another editor instance was open) adopts its draft here instead of
    // minting a fresh id.
    const pendingResume = resumeRef.current
    if (pendingResume) {
      adoptResumeDraft(pendingResume)
      return
    }
    // The entity object is read through the latest-value ref: only the id is
    // a dependency, so a commit or revision restore that keeps the same id
    // never re-triggers a draft load over fresher form state.
    const currentEditing = latestRef.current?.editing ?? null
    if (currentEditing?.id) {
      draftIdRef.current = `draft-${currentEditing.id}`
      const existing = loadDraft(draftIdRef.current)
      if (existing) {
        setName(existing.name)
        setContent(existing.content)
        setDescription(existing.description)
        setType(existing.type as AnyEntityType)
        setSourceUrl(existing.sourceUrl)
        setTags(existing.tags)
        setAliases(existing.aliases ?? [])
        setProperties(existing.properties ?? {})
        savedBaselineRef.current = baselineFromDraft(existing)
        setDraftStatus('saved')
      } else {
        savedBaselineRef.current = baselineFromEntity(currentEditing)
      }
    } else {
      draftIdRef.current = generateDraftId()
      savedBaselineRef.current = latestRef.current?.values ?? null
    }
    // Setters are stable state setters; values flow through latestRef so
    // ordinary typing never re-runs this initialization.
  }, [editing?.id, setName, setContent, setDescription, setType, setSourceUrl, setTags, setAliases, setProperties, adoptResumeDraft])

  // Resume requests raised while THIS editor instance is already mounted
  // (command palette over an open new-note editor) arrive as a new selection
  // object; the initialization effect only re-runs on entity switches, so
  // the adoption happens here. Mount-time requests are consumed above.
  useEffect(() => {
    // Already adopted (the mount path ran first): re-adoption would rewrite
    // a mid-edit tail back onto the same record.
    if (resumeDraft && draftIdRef.current !== resumeDraft.id) {
      adoptResumeDraft(resumeDraft)
    }
  }, [resumeDraft, adoptResumeDraft])

  /**
   * One guarded draft write, shared by the debounce arm and the Retry action.
   * Writes only what diverges from the baseline; when nothing does, it clears
   * a stale status instead of leaving an error chip whose Retry would no-op
   * (plan 264 #15).
   */
  const flushDraft = useCallback((): void => {
    const draftId = draftIdRef.current
    const current = latestRef.current
    const baseline = savedBaselineRef.current
    if (!draftId || !current || !baseline) return
    if (valuesEqual(current.values, baseline)) {
      setDraftStatus(null)
      return
    }
    const result = saveDraft(buildDraft(draftId, current.editing, current.values))
    if (result.status === 'written') {
      savedBaselineRef.current = current.values
      setDraftStatus('saved')
    } else if (result.status === 'skipped-encrypted') {
      setDraftStatus('session-only')
    } else {
      setDraftStatus('error')
    }
  }, [])

  // Debounced draft persistence: arms on field/entity changes, writes only
  // what diverges from the baseline.
  useEffect(() => {
    // After a commit the store hands back a new entity object (and a created
    // note binds its id): re-derive a forgotten draft id and re-baseline to
    // the committed values so the just-saved state is not rewritten.
    const latest = latestRef.current
    if (editing?.id && !draftIdRef.current) {
      draftIdRef.current = `draft-${editing.id}`
      savedBaselineRef.current = latest?.values ?? null
    }
    if (!draftIdRef.current) return
    const timer = setTimeout(flushDraft, DRAFT_DEBOUNCE_MS)
    return () => { clearTimeout(timer) }
  }, [flushDraft, name, content, description, type, sourceUrl, tags, aliases, properties, editing])

  // Flush draft on unmount. Registered once; reads refs, so field changes
  // never tear it down and re-run it.
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const draftId = draftIdRef.current
      const latest = latestRef.current
      const baseline = savedBaselineRef.current
      if (!draftId || !latest || !baseline) return
      if (valuesEqual(latest.values, baseline)) return
      saveDraft(buildDraft(draftId, latest.editing, latest.values))
    }
  }, [])

  /**
   * Invalidates the outgoing draft before a discard or commit removes it, so
   * the unmount flush cannot resurrect it. Returns the forgotten id for the
   * caller to delete from storage.
   */
  const forgetDraft = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const forgottenId = draftIdRef.current
    draftIdRef.current = ''
    savedBaselineRef.current = null
    latestRef.current = null
    setDraftStatus(null)
    return forgottenId
  }, [])

  /**
   * Immediate retry of a failed draft write (status-bar "Retry" action):
   * same guarded write the debounce arm performs, minus the wait. A no-op
   * when nothing diverges from the baseline — it never fabricates a saved
   * state for unchanged values.
   */
  const retryDraftFlush = flushDraft

  return { draftStatus, forgetDraft, retryDraftFlush }
}
