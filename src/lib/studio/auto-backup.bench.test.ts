import { describe, expect, it } from 'vitest'
import { corpusSignature, type CorpusSignatureInput } from './auto-backup'
import type { Entity, Claim } from './types'

/**
 * Corpus-signature benchmark (issue #1330).
 *
 * Not part of the default suite. Run with `pnpm run test:bench` and read the
 * logged table; no absolute threshold is portable across CI CPUs. The
 * assertion only catches a catastrophic regression (a signature pass over a
 * large corpus stalling the schedule check until the test timeout). The
 * signature is computed once per due runner invocation, never per keystroke.
 */
const SIZES = [1_000, 10_000] as const

const makeEntity = (index: number): Entity => ({
  id: `entity-${index}`,
  name: `Benchmark entity ${index}`,
  type: index % 3 === 0 ? 'concept' : 'note',
  description: `Description ${index} with searchable vocabulary`,
  content: `# Entity ${index}\n${'Body paragraph. '.repeat(12)}`,
  tags: [`tag-${index % 10}`, 'benchmark'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  links: [],
})

const makeClaims = (entityCount: number): Claim[] =>
  Array.from({ length: entityCount * 2 }, (_, index) => ({
    id: `claim-${index}`,
    entityId: `entity-${index % entityCount}`,
    statement: `Claim ${index} about entity ${index % entityCount}`,
    confidence: 0.8,
    verification: 'unverified',
    version: 1,
    editHistory: [],
  }))

const makeCorpus = (size: number): CorpusSignatureInput => ({
  entities: Array.from({ length: size }, (_, index) => makeEntity(index)),
  claims: makeClaims(size),
  graph: {
    nodes: Array.from({ length: size }, (_, index) => ({ id: `entity-${index}` })),
    edges: Array.from({ length: size }, (_, index) => ({
      id: `edge-${index}`,
      source: `entity-${index}`,
      target: `entity-${(index + 1) % size}`,
    })),
  },
  mindMap: { nodes: [], edges: [] },
  links: [],
  tags: [{ id: 'tag-0', label: 'benchmark' }],
  graphViews: [{ id: 'view-1', name: 'All entities' }],
  customEntityTypes: [],
})

describe('corpus signature benchmark', () => {
  it('fingerprints 1k and 10k record corpora far below the test timeout', () => {
    const rows: string[] = []
    for (const size of SIZES) {
      const corpus = makeCorpus(size)
      const firstStart = performance.now()
      const first = corpusSignature(corpus)
      const firstMs = performance.now() - firstStart
      const secondStart = performance.now()
      const second = corpusSignature(corpus)
      const secondMs = performance.now() - secondStart

      rows.push(`${size}\tfirst ${firstMs.toFixed(1)}ms\tsecond ${secondMs.toFixed(1)}ms`)
      expect(first.startsWith('v2:')).toBe(true)
      expect(first).toBe(second)
      expect(firstMs).toBeLessThan(30_000)
    }
    process.stdout.write(`\nCorpus signature benchmark (v2, full-component JSON)\n${rows.join('\n')}\n`)
  }, 120_000)
})
