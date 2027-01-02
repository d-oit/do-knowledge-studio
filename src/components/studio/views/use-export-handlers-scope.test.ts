import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { RefObject } from 'react'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('./export-types', () => ({
  todayStamp: vi.fn(() => '2027-01-01'),
  downloadFile: vi.fn(),
  downloadBlob: vi.fn(),
}))

vi.mock('./export-documents', () => ({
  buildPdfExport: vi.fn((entities: { id: string }[]) => new Blob([entities.map((e) => e.id).join(',')])),
  buildDocxExport: vi.fn(async (entities: { id: string }[]) => new Blob([entities.map((e) => e.id).join(',')])),
}))

vi.mock('@/lib/okf/bundle', () => ({
  buildOkfBundle: vi.fn((entities: { id: string }[]) => ({
    files: [{ path: 'index.md', content: entities.map((e) => e.id).join(',') }],
  })),
}))

vi.mock('fflate', () => ({
  zipSync: vi.fn(() => new Uint8Array([1, 2, 3])),
  strToU8: vi.fn((value: string) => new TextEncoder().encode(value)),
  unzipSync: vi.fn(),
  strFromU8: vi.fn((value: Uint8Array) => new TextDecoder().decode(value)),
}))

vi.mock('@/lib/export/encrypt', () => ({
  encryptData: vi.fn((data: string, password: string) => Promise.resolve(`enc:${password}:${data}`)),
  buildEncryptedReaderHtml: vi.fn((encrypted: string) => `<html>${encrypted}</html>`),
}))

vi.mock('./export-helpers', () => ({
  buildJsonExport: vi.fn(
    (entities: { id: string }[], claims: { id: string }[], options?: Record<string, unknown>) =>
      JSON.stringify({ entities, claims, options }),
  ),
  buildMarkdownExport: vi.fn((entities: { id: string }[]) => `md:${entities.map((e) => e.id).join(',')}`),
  buildHtmlExport: vi.fn((entities: { id: string }[]) => `html:${entities.map((e) => e.id).join(',')}`),
  parseImportFile: vi.fn(),
  checkImportSize: vi.fn(() => null),
}))

import { useExportHandlers } from './use-export-handlers'
import { toast } from 'sonner'
import { downloadFile, downloadBlob } from './export-types'
import { buildJsonExport } from './export-helpers'
import { buildPdfExport, buildDocxExport } from './export-documents'
import { buildOkfBundle } from '@/lib/okf/bundle'
import { encryptData } from '@/lib/export/encrypt'
import type { Entity, Claim } from '@/lib/studio/types'
import type { SavedSearch } from '@/lib/studio/saved-searches'
import type { ImportOutcome } from '@/lib/studio/store-types'

/** Secret planted in the record no test selects. */
const SECRET = 'SECRET-1449-never-in-a-selection'

/** Builds an entity with only the fields the resolver reads. */
const makeEntity = (id: string, name: string, overrides: Partial<Entity> = {}): Entity => ({
  id,
  name,
  type: 'note',
  description: '',
  content: '',
  tags: [],
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  links: [],
  ...overrides,
})

const ALPHA = makeEntity('e1', 'Alpha', { tags: ['work'], links: [{ targetId: 'e2', relation: 'cites' }] })
const BETA = makeEntity('e2', 'Beta', { tags: ['work'] })
const SECRET_NOTE = makeEntity('e3', 'Secret note', {
  tags: ['private'],
  content: SECRET,
  description: SECRET,
})

const ENTITIES = [ALPHA, BETA, SECRET_NOTE]
const CLAIMS: Claim[] = [
  { id: 'c1', entityId: 'e1', statement: 's', confidence: 0.9, verification: 'verified' },
  { id: 'c2', entityId: 'e2', statement: 's', confidence: 0.9, verification: 'verified' },
  { id: 'c3', entityId: 'e3', statement: SECRET, confidence: 0.9, verification: 'unverified' },
]

/** The collection used by the saved-search scope tests. */
const COLLECTION: SavedSearch = {
  id: 's1',
  name: 'Work',
  query: '',
  mode: 'lexical',
  types: [],
  tags: ['work'],
  claimStatus: [],
  minConfidence: 0,
  updatedWithinDays: 0,
  hasConflictsOnly: false,
  createdAt: '2027-01-01T00:00:00.000Z',
}

/** The create file input ref. */
const createFileInputRef = (): RefObject<HTMLInputElement | null> => ({
  current: document.createElement('input'),
})

/** Renders the hook over the shared corpus. */
const renderHandlers = (
  overrides: Partial<Parameters<typeof useExportHandlers>[0]> = {},
) => {
  const params: Parameters<typeof useExportHandlers>[0] = {
    entities: ENTITIES,
    claims: CLAIMS,
    savedSearches: [COLLECTION],
    importWithRollback: vi.fn((): ImportOutcome => ({ success: true, backupPersisted: true })),
    resetStore: vi.fn(),
    importPreview: null,
    setImportPreview: vi.fn(),
    fileInputRef: createFileInputRef(),
    ...overrides,
  }
  return renderHook(() => useExportHandlers(params))
}

/** Reads the JSON payload the handler asked the encoder to build. */
const exportedJson = (): { entities: { id: string }[]; claims: { id: string }[] } => {
  const call = vi.mocked(downloadFile).mock.calls.at(-1)
  if (call === undefined) throw new Error('downloadFile was never called')
  return JSON.parse(call[1]) as { entities: { id: string }[]; claims: { id: string }[] }
}

describe('useExportHandlers: scoped export', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('exports the whole workspace by default, unchanged', async () => {
    const { result } = renderHandlers()
    expect(result.current.scopeChoice).toEqual({ kind: 'workspace' })
    expect(result.current.plan.empty).toBe(false)
    await act(async () => { await result.current.handleExport('json') })
    expect(exportedJson().entities.map((e) => e.id)).toEqual(['e1', 'e2', 'e3'])
    // The workspace path keeps its previous copy byte-for-byte, including the
    // pre-existing summary-in-count phrasing of `export.download.jsonBody`.
    expect(toast.success).toHaveBeenCalledWith('JSON export downloaded', {
      description: '3 entities · 3 claims entities exported as JSON.',
    })
  })

  it('exports only the selected records and never the secret beside them', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] }) })
    await act(async () => { await result.current.handleExport('json') })

    const call = vi.mocked(downloadFile).mock.calls.at(-1)
    const artifact = String(call?.[1])
    expect(exportedJson().entities.map((e) => e.id)).toEqual(['e1'])
    expect(exportedJson().claims.map((c) => c.id)).toEqual(['c1'])
    expect(artifact).not.toContain(SECRET)
  })

  it('scopes by tag', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'tag', tag: 'work' }) })
    await act(async () => { await result.current.handleExport('json') })
    expect(exportedJson().entities.map((e) => e.id)).toEqual(['e1', 'e2'])
  })

  it('scopes by the evaluated saved collection', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'saved-search', savedSearchId: 's1' }) })
    await act(async () => { await result.current.handleExport('json') })
    expect(exportedJson().entities.map((e) => e.id)).toEqual(['e1', 'e2'])
  })

  it('drops outgoing links when the policy says so', async () => {
    const { result } = renderHandlers({ links: [
      { id: 'l1', sourceId: 'e1', targetId: 'e3', type: 'cites', createdAt: '2027-01-01T00:00:00.000Z' },
    ] })
    act(() => {
      result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] })
      result.current.setPolicy({ outgoingLinks: 'drop', includeInboundLinks: false })
    })
    await act(async () => { await result.current.handleExport('json') })

    const payload = exportedJson() as unknown as {
      entities: { links: unknown[] }[]
      options?: { links?: unknown[] }
    }
    expect(payload.entities[0].links).toEqual([])
    expect(payload.options?.links).toBeUndefined()
  })
})

describe('useExportHandlers: every encoder sees the scoped payload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('feeds markdown, html, pdf, docx and okf from the same selection', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] }) })
    for (const format of ['markdown', 'html', 'pdf', 'docx', 'okf'] as const) {
      await act(async () => { await result.current.handleExport(format) })
    }
    expect(vi.mocked(downloadFile).mock.calls[0][1]).toBe('md:e1')
    expect(vi.mocked(downloadFile).mock.calls[1][1]).toBe('html:e1')
    expect(vi.mocked(buildPdfExport).mock.calls[0][0].map((e) => e.id)).toEqual(['e1'])
    expect(vi.mocked(buildDocxExport).mock.calls[0][0].map((e) => e.id)).toEqual(['e1'])
    expect(vi.mocked(buildOkfBundle).mock.calls[0][0].map((e) => e.id)).toEqual(['e1'])
    expect(downloadBlob).toHaveBeenCalledTimes(3)
  })

  it('encrypts the scoped payload with the same password requirement', async () => {
    const { result } = renderHandlers()
    act(() => {
      result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] })
      result.current.setPassword('secret')
      result.current.setConfirm('secret')
    })
    await act(async () => { await result.current.handleExport('encrypted') })

    const encryptedPayload = vi.mocked(encryptData).mock.calls[0][0]
    expect(encryptedPayload).not.toContain(SECRET)
    expect(JSON.parse(encryptedPayload).entities.map((e: { id: string }) => e.id)).toEqual(['e1'])
    expect(encryptData).toHaveBeenCalledWith(encryptedPayload, 'secret')
    expect(toast.success).toHaveBeenCalledWith('Encrypted export downloaded', expect.anything())
  })

  it('still refuses a scoped encrypted export without a matching password', async () => {
    const { result } = renderHandlers()
    act(() => {
      result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] })
      result.current.setPassword('secret')
      result.current.setConfirm('other')
    })
    await act(async () => { await result.current.handleExport('encrypted') })
    expect(encryptData).not.toHaveBeenCalled()
    expect(downloadFile).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Password fields must match and not be empty.')
  })
})

describe('useExportHandlers: honest completion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('refuses an empty scope instead of exporting the full corpus', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'entities', entityIds: [] }) })
    await act(async () => { await result.current.handleExport('json') })

    expect(buildJsonExport).not.toHaveBeenCalled()
    expect(downloadFile).not.toHaveBeenCalled()
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Nothing selected — export cancelled', {
      description: expect.stringContaining('full workspace'),
    })
  })

  it('warns when a selected record no longer exists', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1', 'gone'] }) })
    await act(async () => { await result.current.handleExport('json') })

    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining('skipped'),
      { description: expect.stringContaining('no longer exist') },
    )
    // A partial export still delivers the records it could honour.
    expect(exportedJson().entities.map((e) => e.id)).toEqual(['e1'])
  })

  it('states the scope when a scoped export is complete', async () => {
    const { result } = renderHandlers()
    act(() => { result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] }) })
    await act(async () => { await result.current.handleExport('json') })

    expect(toast.warning).not.toHaveBeenCalled()
    const [title, options] = vi.mocked(toast.success).mock.calls[0]
    expect(title).toBe('JSON export downloaded')
    expect((options as { description: string }).description).toContain('1 of 3 entities')
  })

  it('warns when the link policy removes a record', async () => {
    const { result } = renderHandlers()
    act(() => {
      result.current.setScopeChoice({ kind: 'entities', entityIds: ['e1'] })
      result.current.setPolicy({ outgoingLinks: 'drop', includeInboundLinks: false })
    })
    await act(async () => { await result.current.handleExport('markdown') })

    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining('skipped'),
      { description: expect.stringContaining('removed by the link policy') },
    )
  })
})
