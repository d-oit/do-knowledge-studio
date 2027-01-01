/**
 * Offline import panel (#1466): a local file, a preview, then an explicit Add.
 *
 * These are the app-level promises the preview module cannot make on its own:
 * choosing/cancelling a file stores nothing, Add stores proposals only, and a
 * re-import leaves an existing decision alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  buildBundleSource,
  buildProposalBatch,
  buildProposalItem,
  type BundleConcept,
} from 'dks-core'
import { useStudioStore } from '@/lib/studio/store'
import type { Entity } from '@/lib/studio/types'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast }))

vi.mock('lucide-react', () => ({
  Upload: () => <span data-testid="icon-upload" />,
}))

import { McpProposalImportPanel } from './mcp-proposal-import-panel'

const CONCEPTS: BundleConcept[] = [
  {
    id: 'alpha',
    name: 'Alpha',
    type: 'Concept',
    description: '',
    content: 'Alpha body',
    tags: [],
    trustTier: 'unverified',
    sources: [],
    claims: [],
    relatedIds: [],
  },
]

const PROPOSED_AT = '2027-01-01T00:00:00.000Z'
const claimItem = () =>
  buildProposalItem({
    proposedAt: PROPOSED_AT,
    payload: { kind: 'claim', statement: 'Alpha scales', confidence: 1 },
    source: { conceptId: 'alpha', conceptName: 'Alpha', conceptRevision: 'rev-1' },
    evidence: 'Alpha body',
    model: 'dks-mcp',
  })

const batchText = (): string =>
  JSON.stringify(
    buildProposalBatch({
      source: buildBundleSource(CONCEPTS, '0.2.1'),
      items: [claimItem()],
      createdAt: PROPOSED_AT,
    }),
  )

const entity = (overrides: Partial<Entity> = {}): Entity => ({
  id: 'e-alpha',
  name: 'Alpha',
  type: 'concept',
  description: '',
  content: '',
  tags: [],
  createdAt: PROPOSED_AT,
  updatedAt: PROPOSED_AT,
  links: [],
  ...overrides,
})

const fileInput = (): HTMLInputElement =>
  document.querySelector('input[type="file"]') as HTMLInputElement

const chooseFile = async (text: string): Promise<void> => {
  const file = new File([text], 'proposals.json', { type: 'application/json' })
  await act(async () => {
    fireEvent.change(fileInput(), { target: { files: [file] } })
  })
}

const renderPanel = (): void => {
  render(<McpProposalImportPanel />)
}

describe('McpProposalImportPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStudioStore.setState({
      entities: [entity()],
      claims: [],
      proposals: [],
      entityHistory: [],
      historyIndex: -1,
    })
    useStudioStore.getState().pushHistory()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('previews a chosen file without storing anything', async () => {
    renderPanel()
    await chooseFile(batchText())

    await waitFor(() => {
      expect(screen.getByText('Review before importing')).toBeTruthy()
    })
    expect(screen.getByText('1 to import · 0 already present · 0 refused')).toBeTruthy()
    expect(screen.getByText(/Source bundle bundle-/)).toBeTruthy()
    expect(screen.getByText('Alpha scales')).toBeTruthy()
    expect(useStudioStore.getState().proposals).toHaveLength(0)
  })

  it('stores only pending proposals after the explicit add', async () => {
    renderPanel()
    await chooseFile(batchText())
    await waitFor(() => {
      expect(screen.getByText('Add to review inbox')).toBeTruthy()
    })

    await act(async () => {
      fireEvent.click(screen.getByText('Add to review inbox'))
    })

    expect(useStudioStore.getState().proposals).toHaveLength(1)
    expect(useStudioStore.getState().proposals[0]).toMatchObject({
      kind: 'claim',
      noteId: 'e-alpha',
      status: 'pending',
      provider: 'mcp',
    })
    // Canonical data is untouched by an import.
    expect(useStudioStore.getState().claims).toHaveLength(0)
    expect(useStudioStore.getState().entities[0]?.links).toEqual([])
    expect(toast.success).toHaveBeenCalled()
  })

  it('cancels a preview without storing anything', async () => {
    renderPanel()
    await chooseFile(batchText())
    await waitFor(() => {
      expect(screen.getByText('Cancel')).toBeTruthy()
    })

    await act(async () => {
      fireEvent.click(screen.getByText('Cancel'))
    })

    expect(screen.queryByText('Review before importing')).toBeNull()
    expect(useStudioStore.getState().proposals).toHaveLength(0)
  })

  it('refuses an oversized file WITHOUT reading it into memory', async () => {
    renderPanel()
    // A File stand-in whose `text()` records the call: the byte cap must fire
    // before the content is read, not after.
    const read = vi.fn(async () => '{}')
    const huge = {
      name: 'huge.json',
      type: 'application/json',
      size: 4 * 1024 * 1024 + 1,
      text: read,
    } as unknown as File
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [huge] } })
    })

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('larger than an import batch')
    })
    expect(read).not.toHaveBeenCalled()
    expect(useStudioStore.getState().proposals).toHaveLength(0)
  })

  it('reports a file that is not JSON and stores nothing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderPanel()
    await chooseFile('not json at all')

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('not valid JSON')
    })
    expect(useStudioStore.getState().proposals).toHaveLength(0)
    expect(consoleError).toHaveBeenCalled()
  })

  it('reports a foreign document by name', async () => {
    renderPanel()
    await chooseFile(JSON.stringify({ format: 'okf-bundle', version: 1 }))

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('not a proposal batch')
    })
    expect(useStudioStore.getState().proposals).toHaveLength(0)
  })

  it('keeps a decided proposal through a re-import', async () => {
    renderPanel()
    await chooseFile(batchText())
    await waitFor(() => {
      expect(screen.getByText('Add to review inbox')).toBeTruthy()
    })
    await act(async () => {
      fireEvent.click(screen.getByText('Add to review inbox'))
    })
    await act(async () => {
      useStudioStore.getState().acceptProposal(useStudioStore.getState().proposals[0]?.id ?? '')
    })

    await chooseFile(batchText())
    await waitFor(() => {
      expect(screen.getByText('0 to import · 1 already present · 0 refused')).toBeTruthy()
    })
    const addButton = screen.getByText('Add to review inbox').closest('button')
    expect(addButton?.disabled).toBe(true)
    expect(useStudioStore.getState().proposals[0]?.status).toBe('accepted')
    expect(useStudioStore.getState().claims).toHaveLength(1)
  })

  it('lists an imported proposal with its provenance and accept action', async () => {
    renderPanel()
    await chooseFile(batchText())
    await waitFor(() => {
      expect(screen.getByText('Add to review inbox')).toBeTruthy()
    })
    await act(async () => {
      fireEvent.click(screen.getByText('Add to review inbox'))
    })

    expect(screen.getByText('Imported proposals')).toBeTruthy()
    expect(screen.getByText(/From bundle-/)).toBeTruthy()
    expect(screen.getByText(/source concept Alpha/)).toBeTruthy()
    expect(screen.getByLabelText('Accept proposal: Alpha scales')).toBeTruthy()
  })
})
