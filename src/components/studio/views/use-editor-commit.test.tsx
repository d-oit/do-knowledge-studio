import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { Entity } from '@/lib/studio/types'
import { buildMentionToken } from '@/lib/editor/mention'
import { useEditorCommit } from './use-editor-commit'

const removeDraftMock = vi.fn()
vi.mock('@/lib/editor', () => ({
  removeDraft: (...args: unknown[]) => removeDraftMock(...(args as [string])),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const ALICE: Entity = {
  id: 'alice-1',
  name: 'Alice',
  type: 'person',
  description: '',
  content: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
}

const baseParams = (overrides: Partial<Parameters<typeof useEditorCommit>[0]> = {}) => ({
  editing: null as Entity | null,
  entities: [ALICE] as Entity[],
  name: 'New Note',
  type: 'note' as const,
  description: '',
  content: '',
  sourceUrl: '',
  tags: [] as string[],
  aliases: [] as string[],
  properties: {} as Record<string, string>,
  setContent: vi.fn(),
  commitEntities: vi.fn(),
  adoptCommittedEntity: vi.fn(),
  forgetDraft: vi.fn(() => 'draft-generated-1'),
  announce: vi.fn(),
  ...overrides,
})

describe('useEditorCommit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps one entity id across repeated saves of a new note', () => {
    const commitEntities = vi.fn()
    const { result } = renderHook((p) => useEditorCommit(p), {
      initialProps: baseParams({ commitEntities }),
    })

    act(() => { result.current.handleSave() })
    act(() => { result.current.handleSave() })

    expect(commitEntities).toHaveBeenCalledTimes(2)
    const firstId = (commitEntities.mock.calls[0]?.[0] as Entity[])[0]?.id
    const secondId = (commitEntities.mock.calls[1]?.[0] as Entity[])[0]?.id
    expect(firstId).toBeTruthy()
    expect(secondId).toBe(firstId)
  })

  it('binds the editor to a created note exactly once', () => {
    const commitEntities = vi.fn()
    const adoptCommittedEntity = vi.fn()
    const { result } = renderHook((p) => useEditorCommit(p), {
      initialProps: baseParams({ commitEntities, adoptCommittedEntity }),
    })

    act(() => { result.current.handleSave() })
    act(() => { result.current.handleSave() })

    expect(adoptCommittedEntity).toHaveBeenCalledTimes(1)
    expect(adoptCommittedEntity).toHaveBeenCalledWith(
      (commitEntities.mock.calls[0]?.[0] as Entity[])[0]?.id,
    )
  })

  it('keeps the editor open when a new note with mentions is saved', () => {
    const commitEntities = vi.fn()
    const adoptCommittedEntity = vi.fn()
    const forgetDraft = vi.fn(() => 'draft-generated-1')
    const { result } = renderHook((p) => useEditorCommit(p), {
      initialProps: baseParams({
        commitEntities,
        content: `See ${buildMentionToken('alice-1', 'Alice')}`,
        adoptCommittedEntity,
        forgetDraft,
      }),
    })

    act(() => { result.current.handleSave() })

    const batch = commitEntities.mock.calls[0]?.[0] as Entity[]
    expect(batch).toHaveLength(2)
    // The mentioned entity gains a backlink pointing at the new note.
    expect(batch[1]?.links).toContainEqual({ targetId: batch[0]?.id, relation: 'mentioned-in' })
    expect(adoptCommittedEntity).toHaveBeenCalledTimes(1)
    expect(forgetDraft).toHaveBeenCalledTimes(1)
    expect(removeDraftMock).toHaveBeenCalledWith('draft-generated-1')
  })

  it('announces create on the first save and update on the second', () => {
    const announce = vi.fn()
    const { result } = renderHook((p) => useEditorCommit(p), {
      initialProps: baseParams({ announce }),
    })

    act(() => { result.current.handleSave() })
    act(() => { result.current.handleSave() })

    expect(announce.mock.calls[0]?.[0]).toBe('Created New Note')
    expect(announce.mock.calls[1]?.[0]).toBe('Saved New Note')
  })
})
