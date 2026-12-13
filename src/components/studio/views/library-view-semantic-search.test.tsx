import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  libraryViewState,
  getMockSearchSemantic,
  mockSetSemanticSearchEnabled,
  resetLibraryViewMocks,
  SEMANTIC_DEBOUNCE_PROBE_MS,
} from './library-view.test-helpers'
import { LibraryView } from './library-view'
const mockSearchSemantic = getMockSearchSemantic()

describe('LibraryView semantic search', () => {
  beforeEach(resetLibraryViewMocks)

  it('semantic toggle drives the store action', () => {
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('switch', { name: 'Hybrid search' }))
    expect(mockSetSemanticSearchEnabled).toHaveBeenCalledWith(true)
  })

  it('passes the active type filter into the semantic search', async () => {
    vi.useFakeTimers()
    try {
      libraryViewState.currentSemanticSearchEnabled = true
      libraryViewState.currentSearchQuery = 'triz'
      libraryViewState.currentTypeFilter = 'note'
      mockSearchSemantic.mockResolvedValue({ source: 'hybrid', results: [] })

      render(<LibraryView />)
      await act(async () => {
        vi.advanceTimersByTime(SEMANTIC_DEBOUNCE_PROBE_MS)
      })

      expect(mockSearchSemantic).toHaveBeenCalledTimes(1)
      const filter = mockSearchSemantic.mock.calls[0]?.[5]
      expect(filter?.({ id: 'e1', type: 'entity', entityType: 'note' })).toBe(true)
      expect(filter?.({ id: 'e2', type: 'entity', entityType: 'concept' })).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('labels each hybrid hit with the retrievers that matched it', async () => {
    vi.useFakeTimers()
    try {
      libraryViewState.currentSemanticSearchEnabled = true
      libraryViewState.currentSearchQuery = 'alpha'
      mockSearchSemantic.mockResolvedValue({
        source: 'hybrid',
        results: [
          {
            id: 'ent-1',
            type: 'entity',
            name: 'Alpha Concept',
            snippet: 'First concept',
            score: 1,
            signals: ['semantic', 'lexical'],
          },
          {
            id: 'ent-2',
            type: 'entity',
            name: 'Beta Note',
            snippet: 'A note',
            score: 0.5,
            signals: ['semantic'],
          },
        ],
      })

      render(<LibraryView />)
      await act(async () => {
        vi.advanceTimersByTime(SEMANTIC_DEBOUNCE_PROBE_MS)
      })

      // The badge is text, not colour, so the signal survives greyscale.
      expect(screen.getByText('Keyword + meaning')).toBeInTheDocument()
      expect(screen.getByText('Meaning')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps semantic relevance order regardless of direction (#1337)', async () => {
    vi.useFakeTimers()
    try {
      libraryViewState.currentSemanticSearchEnabled = true
      libraryViewState.currentSearchQuery = 'alpha'
      // The helper's default sortDir is 'asc' — the pre-#1337 code reversed
      // relevance for ascending and put Alpha Concept first.
      mockSearchSemantic.mockResolvedValue({
        source: 'hybrid',
        results: [
          { id: 'ent-2', type: 'entity', name: 'Beta Note', snippet: 'A note', score: 1, signals: ['semantic'] },
          { id: 'ent-1', type: 'entity', name: 'Alpha Concept', snippet: 'First concept', score: 0.5, signals: ['lexical'] },
        ],
      })

      render(<LibraryView />)
      await act(async () => {
        vi.advanceTimersByTime(SEMANTIC_DEBOUNCE_PROBE_MS)
      })

      // Rank order survives: Beta Note (score 1) renders before Alpha Concept.
      const beta = screen.getByText('Beta Note')
      const alpha = screen.getByText('Alpha Concept')
      expect(beta.compareDocumentPosition(alpha) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sorts semantic matches when a search field is chosen (#1337)', async () => {
    vi.useFakeTimers()
    try {
      libraryViewState.currentSemanticSearchEnabled = true
      libraryViewState.currentSearchQuery = 'alpha'
      mockSearchSemantic.mockResolvedValue({
        source: 'hybrid',
        results: [
          { id: 'ent-2', type: 'entity', name: 'Beta Note', snippet: 'A note', score: 1, signals: ['semantic'] },
          { id: 'ent-1', type: 'entity', name: 'Alpha Concept', snippet: 'First concept', score: 0.5, signals: ['lexical'] },
        ],
      })

      render(<LibraryView />)
      await act(async () => {
        vi.advanceTimersByTime(SEMANTIC_DEBOUNCE_PROBE_MS)
      })

      // Choosing Name sorts the matches (helper default sortDir 'asc').
      fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), {
        target: { value: 'name' },
      })
      const beta = screen.getByText('Beta Note')
      const alpha = screen.getByText('Alpha Concept')
      expect(alpha.compareDocumentPosition(beta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-runs the semantic search when the type filter changes', async () => {
    vi.useFakeTimers()
    try {
      libraryViewState.currentSemanticSearchEnabled = true
      libraryViewState.currentSearchQuery = 'triz'
      libraryViewState.currentTypeFilter = 'note'
      mockSearchSemantic.mockResolvedValue({ source: 'hybrid', results: [] })

      const { rerender } = render(<LibraryView />)
      await act(async () => {
        vi.advanceTimersByTime(SEMANTIC_DEBOUNCE_PROBE_MS)
      })
      expect(mockSearchSemantic).toHaveBeenCalledTimes(1)

      libraryViewState.currentTypeFilter = 'concept'
      rerender(<LibraryView />)
      await act(async () => {
        vi.advanceTimersByTime(SEMANTIC_DEBOUNCE_PROBE_MS)
      })

      expect(mockSearchSemantic).toHaveBeenCalledTimes(2)
      const filter = mockSearchSemantic.mock.calls[1]?.[5]
      expect(filter?.({ id: 'e1', type: 'entity', entityType: 'concept' })).toBe(true)
      expect(filter?.({ id: 'e2', type: 'entity', entityType: 'note' })).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
