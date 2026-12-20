import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { renderHook, act, render, cleanup } from '@testing-library/react'
import type { Entity } from '@/lib/studio/types'
import { saveDraft, loadDraft, type EditorDraft } from '@/lib/editor'
import { useEditorDraft } from './use-editor-draft'

vi.mock('@/lib/editor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/editor')>()
  return {
    ...actual,
    saveDraft: vi.fn(actual.saveDraft),
    loadDraft: vi.fn(actual.loadDraft),
    removeDraft: vi.fn(actual.removeDraft),
    generateDraftId: vi.fn(actual.generateDraftId),
  }
})

const atRestState = vi.hoisted(() => ({ enabled: false }))
vi.mock('@/lib/studio/at-rest-session', () => ({
  isAtRestEncryptionEnabled: () => atRestState.enabled,
}))

/** Stable stand-in for the store's clear action (identity must not change). */
const stableOnResumeConsumed = (): void => undefined

const EDITING_ENTITY: Entity = {
  id: 'ent-1',
  name: 'Stored',
  type: 'note',
  description: 'stored description',
  content: 'stored body',
  tags: ['stored'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
}

const makeSetters = () => ({
  setName: vi.fn(),
  setContent: vi.fn(),
  setDescription: vi.fn(),
  setType: vi.fn(),
  setSourceUrl: vi.fn(),
  setTags: vi.fn(),
  setAliases: vi.fn(),
  setProperties: vi.fn(),
})

// The component's setters are stable across renders; the shared identity keeps
// the draft hook's initialization effect from re-running on value changes.
const setters = makeSetters()
// The store's clear action is a stable identity, like the setters.
const clearPendingResumeDraft = vi.fn()

const baseProps = (overrides: Partial<Parameters<typeof useEditorDraft>[0]> = {}) => ({
  editing: null as Entity | null,
  name: '',
  content: '',
  description: '',
  type: 'note' as const,
  sourceUrl: '',
  tags: [] as string[],
  aliases: [] as string[],
  properties: {} as Record<string, string>,
  resumeDraft: null,
  onResumeConsumed: clearPendingResumeDraft,
  ...setters,
  ...overrides,
})

/** A validated new-note draft record, as Home's list would hand over. */
const RESUME_DRAFT: EditorDraft = {
  id: 'resume-draft-1',
  entityId: null,
  name: 'Resumed title',
  content: 'Resumed body',
  description: '',
  type: 'note',
  sourceUrl: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  version: 1,
}

describe('useEditorDraft', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    atRestState.enabled = false
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('writes nothing for a pristine new note, on mount or unmount', () => {
    const { unmount } = renderHook((p) => useEditorDraft(p), { initialProps: baseProps() })

    act(() => { vi.advanceTimersByTime(600) })
    expect(saveDraft).not.toHaveBeenCalled()

    unmount()
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('writes once per settled change under the debounce, never synchronously', () => {
    const { rerender, unmount } = renderHook((p) => useEditorDraft(p), { initialProps: baseProps() })

    rerender(baseProps({ name: 'first' }))
    expect(saveDraft).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(500) })
    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveDraft).mock.calls[0]?.[0]).toMatchObject({ name: 'first' })

    rerender(baseProps({ name: 'second' }))
    act(() => { vi.advanceTimersByTime(500) })
    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(vi.mocked(saveDraft).mock.calls[1]?.[0]).toMatchObject({ name: 'second' })

    // Both writes settled; the unmount flush must not add a third.
    unmount()
    expect(saveDraft).toHaveBeenCalledTimes(2)
  })

  it('flushes exactly one pending write when unmounted inside the debounce window', () => {
    const { rerender, unmount } = renderHook((p) => useEditorDraft(p), { initialProps: baseProps() })

    rerender(baseProps({ content: 'pending body' }))
    unmount()

    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveDraft).mock.calls[0]?.[0]).toMatchObject({ content: 'pending body' })
  })

  it('re-baselines on an editing change so a bound committed note writes nothing', () => {
    const { rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({ name: 'Saved title', content: 'Saved body' }),
    })

    rerender(baseProps({
      editing: EDITING_ENTITY,
      name: 'Stored',
      content: 'stored body',
      description: 'stored description',
      tags: ['stored'],
    }))
    act(() => { vi.advanceTimersByTime(600) })

    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('restores a stored draft and does not immediately rewrite it', () => {
    const seededDraft = {
      id: 'draft-ent-1',
      entityId: 'ent-1',
      name: 'Draft title',
      content: 'Draft body',
      description: '',
      type: 'note',
      sourceUrl: '',
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      version: 1,
    }
    // The draft id is `draft-<entityId>`, so the storage key doubles the prefix.
    localStorage.setItem('draft:draft-ent-1', JSON.stringify(seededDraft))

    const restoreSetters = makeSetters()
    const initialProps = baseProps({
      editing: EDITING_ENTITY,
      name: 'Stored',
      content: 'stored body',
      ...restoreSetters,
    })
    const { rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps,
    })

    expect(restoreSetters.setName).toHaveBeenCalledWith('Draft title')
    expect(restoreSetters.setContent).toHaveBeenCalledWith('Draft body')

    // The component adopts the restored values; the settled form state then
    // matches what storage already holds, so no rewrite follows.
    rerender(baseProps({
      editing: EDITING_ENTITY,
      name: 'Draft title',
      content: 'Draft body',
    }))
    act(() => { vi.advanceTimersByTime(600) })

    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('a forgotten draft cannot be resurrected by the unmount flush', () => {
    const { result, rerender, unmount } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({ editing: EDITING_ENTITY, name: 'Stored', content: 'stored body' }),
    })

    rerender(baseProps({ editing: EDITING_ENTITY, name: 'typed', content: 'stored body' }))

    expect(result.current.forgetDraft()).toBe('draft-ent-1')
    unmount()

    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('keeps a pristine StrictMode mount silent and debounces to a single write', () => {
    const pristine = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps(),
      wrapper: ({ children }) => <StrictMode>{children}</StrictMode>,
    })
    act(() => { vi.advanceTimersByTime(600) })
    expect(saveDraft).not.toHaveBeenCalled()
    pristine.unmount()

    const typed = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps(),
      wrapper: ({ children }) => <StrictMode>{children}</StrictMode>,
    })
    typed.rerender(baseProps({ name: 'strict' }))
    expect(saveDraft).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(500) })
    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveDraft).mock.calls[0]?.[0]).toMatchObject({ name: 'strict' })
  })

  it('a StrictMode resume does not let the mount flush wipe the adopted record', async () => {
    // Real record in storage, as Home's list hands it over.
    expect(saveDraft(RESUME_DRAFT).status).toBe('written')
    // Field state lives in the store, so adoption's setters must flow back
    // into the hook's props on the next render — mocked no-op setters would
    // not reproduce that (and would hide the flush wipe this test pins).
    const { useState, useCallback } = await import('react')
    const HookHost = ({ resumeDraft }: { resumeDraft: EditorDraft | null }) => {
      const [fields, setFields] = useState({
        name: '', content: '', description: '', type: 'note' as const,
        sourceUrl: '', tags: [] as string[], aliases: [] as string[],
        properties: {} as Record<string, string>,
      })
      // Stable identities, like the store's slice setters: a new identity per
      // render would re-create adoptResumeDraft and loop the init effect.
      const setName = useCallback((v: string) => setFields((f) => ({ ...f, name: v })), [])
      const setContent = useCallback((v: string) => setFields((f) => ({ ...f, content: v })), [])
      const setDescription = useCallback((v: string) => setFields((f) => ({ ...f, description: v })), [])
      const setType = useCallback((v: string) => setFields((f) => ({ ...f, type: v }) as typeof f), [])
      const setSourceUrl = useCallback((v: string) => setFields((f) => ({ ...f, sourceUrl: v })), [])
      const setTags = useCallback((v: string[]) => setFields((f) => ({ ...f, tags: v })), [])
      const setAliases = useCallback((v: string[]) => setFields((f) => ({ ...f, aliases: v })), [])
      const setProperties = useCallback(
        (v: Record<string, string>) => setFields((f) => ({ ...f, properties: v })),
        [],
      )
      useEditorDraft({
        editing: null,
        name: fields.name,
        content: fields.content,
        description: fields.description,
        type: fields.type,
        sourceUrl: fields.sourceUrl,
        tags: fields.tags,
        aliases: fields.aliases,
        properties: fields.properties,
        setName,
        setContent,
        setDescription,
        setType: setType as never,
        setSourceUrl,
        setTags,
        setAliases,
        setProperties,
        resumeDraft,
        onResumeConsumed: stableOnResumeConsumed,
      })
      return null
    }
    const unmount = render(<StrictMode><HookHost resumeDraft={RESUME_DRAFT} /></StrictMode>).unmount
    // The wipe (when present) happens in the StrictMode remount's flush, so
    // it is observable before the final unmount; unmount after asserting.
    const record = loadDraft(RESUME_DRAFT.id)
    expect(record).toMatchObject({ name: 'Resumed title', content: 'Resumed body' })
    unmount()
    cleanup()
    expect(loadDraft(RESUME_DRAFT.id)).toMatchObject({ name: 'Resumed title' })
  })

  it('reports session-only under at-rest encryption instead of saved', () => {
    atRestState.enabled = true
    const { result, rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({ editing: EDITING_ENTITY, name: 'Stored', content: 'stored body' }),
    })

    rerender(baseProps({ editing: EDITING_ENTITY, name: 'edited', content: 'stored body' }))
    act(() => { vi.advanceTimersByTime(500) })

    expect(result.current.draftStatus).toBe('session-only')
    expect(result.current.draftStatus).not.toBe('saved')
    expect(localStorage.getItem('draft:ent-1')).toBeNull()
  })

  it('retries a failed draft write into a real saved state', () => {
    vi.mocked(saveDraft).mockReturnValueOnce({ status: 'error' })
    const { result, rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({ editing: EDITING_ENTITY }),
    })

    rerender(baseProps({ editing: EDITING_ENTITY, name: 'edited' }))
    act(() => { vi.advanceTimersByTime(500) })
    expect(result.current.draftStatus).toBe('error')

    // No further override: the retry call runs the real (succeeding) saveDraft.
    act(() => { result.current.retryDraftFlush() })
    expect(result.current.draftStatus).toBe('saved')
    expect(localStorage.getItem('draft:draft-ent-1')).not.toBeNull()
  })

  it('retry is a no-op while nothing diverges from the baseline', () => {
    const { result } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({
        editing: EDITING_ENTITY,
        name: EDITING_ENTITY.name,
        content: EDITING_ENTITY.content,
        description: EDITING_ENTITY.description,
        tags: EDITING_ENTITY.tags,
      }),
    })
    const writesBefore = vi.mocked(saveDraft).mock.calls.length
    act(() => { result.current.retryDraftFlush() })
    expect(vi.mocked(saveDraft).mock.calls.length).toBe(writesBefore)
    expect(result.current.draftStatus).toBeNull()
  })

  it('clears a stale error when the edit returns to the baseline (plan 264 #15)', () => {
    const saveDraftMock = vi.mocked(saveDraft)
    const realImplementation = saveDraftMock.getMockImplementation()
    // Every write fails until restored, so the baseline cannot move and the
    // error is the state under test.
    saveDraftMock.mockReturnValue({ status: 'error' })
    const storedProps = baseProps({
      editing: EDITING_ENTITY,
      name: EDITING_ENTITY.name,
      content: EDITING_ENTITY.content,
      description: EDITING_ENTITY.description,
      tags: EDITING_ENTITY.tags,
    })
    const { result, rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: storedProps,
    })

    rerender({ ...storedProps, name: 'edited' })
    act(() => { vi.advanceTimersByTime(500) })
    expect(result.current.draftStatus).toBe('error')
    if (realImplementation) saveDraftMock.mockImplementation(realImplementation)

    // Back to the stored values: nothing diverges, so there is nothing to
    // retry and the error chip must not linger.
    rerender(storedProps)
    act(() => { vi.advanceTimersByTime(500) })
    expect(result.current.draftStatus).toBeNull()
  })

  it('adopts a resume selection: every field applied, autosave stays pristine', () => {
    const { rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({ resumeDraft: RESUME_DRAFT }),
    })

    expect(setters.setName).toHaveBeenCalledWith('Resumed title')
    expect(setters.setContent).toHaveBeenCalledWith('Resumed body')
    expect(setters.setType).toHaveBeenCalledWith('note')
    expect(clearPendingResumeDraft).toHaveBeenCalled()

    // The component adopts the record's values; the settled form state then
    // matches the draft baseline, so adoption never rewrites the record.
    rerender(baseProps({
      name: 'Resumed title',
      content: 'Resumed body',
    }))
    act(() => { vi.advanceTimersByTime(600) })
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('keeps autosave on the resumed draft id, so commit removes that record', () => {
    const { result, rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps({ resumeDraft: RESUME_DRAFT }),
    })

    rerender(baseProps({
      resumeDraft: RESUME_DRAFT,
      name: 'Edited title',
      content: 'Resumed body',
    }))
    act(() => { vi.advanceTimersByTime(500) })

    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveDraft).mock.calls[0]?.[0]).toMatchObject({
      id: 'resume-draft-1',
      entityId: null,
      name: 'Edited title',
    })
    // The editor's commit/discard paths forget before removing; the resumed
    // id must be the one they invalidate.
    expect(result.current.forgetDraft()).toBe('resume-draft-1')
  })

  it('adopts a resume raised while the editor is already mounted', () => {
    const { rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps(),
    })

    rerender(baseProps({ resumeDraft: RESUME_DRAFT }))
    expect(setters.setName).toHaveBeenCalledWith('Resumed title')
    expect(clearPendingResumeDraft).toHaveBeenCalled()

    rerender(baseProps({ name: 'Resumed title', content: 'Resumed body' }))
    act(() => { vi.advanceTimersByTime(600) })
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it("flushes the outgoing editor's pending tail into its own draft before adopting", () => {
    const { rerender } = renderHook((p) => useEditorDraft(p), {
      initialProps: baseProps(),
    })

    rerender(baseProps({ name: 'in-progress', content: 'typed tail' }))
    // Resume arrives inside the debounce window: the outgoing draft id is the
    // hook-minted random one, and its pending tail must land there. Field
    // state persists across the store-driven re-render, as in the app.
    rerender(baseProps({ resumeDraft: RESUME_DRAFT, name: 'in-progress', content: 'typed tail' }))

    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveDraft).mock.calls[0]?.[0]).toMatchObject({
      name: 'in-progress',
      content: 'typed tail',
    })
    expect(vi.mocked(saveDraft).mock.calls[0]?.[0].id).not.toBe('resume-draft-1')

    rerender(baseProps({ name: 'Resumed title', content: 'Resumed body' }))
    act(() => { vi.advanceTimersByTime(600) })
    expect(saveDraft).toHaveBeenCalledTimes(1)
  })
})
