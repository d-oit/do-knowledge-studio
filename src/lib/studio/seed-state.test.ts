import { describe, it, expect, vi } from 'vitest'
import { buildSeedState } from './seed-state'
import { seedClaims, seedEntities } from './seed-data'

describe('buildSeedState', () => {
  it('returns the same corpus as the shipped seed data', () => {
    const seed = buildSeedState()
    expect(seed.entities).toEqual(seedEntities)
    expect(seed.claims).toEqual(seedClaims)
  })

  it('hands out an independent copy each call', () => {
    const first = buildSeedState()
    first.entities[0].name = 'mutated'
    first.claims[0].statement = 'mutated'

    // A caller mutating its own state must not corrupt the module-level
    // seed arrays every later store initialization reads from.
    const second = buildSeedState()
    expect(second.entities[0].name).not.toBe('mutated')
    expect(second.claims[0].statement).not.toBe('mutated')
    expect(seedEntities[0].name).not.toBe('mutated')
  })

  it('returns a fresh chat array rather than the shared module array', () => {
    const first = buildSeedState()
    const second = buildSeedState()
    expect(first.chat).not.toBe(second.chat)
    expect(first.entities).not.toBe(second.entities)
    expect(first.claims).not.toBe(second.claims)
  })

  it('clones the whole seed value object, so a new mutable default cannot leak by reference', () => {
    // graph/mindMap/links/tags are undefined in today's seed, but the header
    // promises every seed value is cloned. Cloning one fixed list of keys
    // would silently share any new object-valued default (plan 264 #27); the
    // clone must receive the whole seed object.
    const spy = vi.spyOn(globalThis, 'structuredClone')
    buildSeedState()
    expect(spy).toHaveBeenCalledTimes(1)
    const cloned = spy.mock.calls[0]?.[0] as Record<string, unknown>
    expect(Object.keys(cloned).sort()).toEqual(
      ['chat', 'chatLoading', 'claims', 'currentView', 'entities', 'graph', 'links', 'mindMap', 'rightPanelOpen', 'searchQuery', 'semanticSearchEnabled', 'sortBy', 'sortDir', 'tags', 'typeFilter'],
    )
  })

  it('gives every object-valued seed key its own reference per call', () => {
    const first = buildSeedState()
    const second = buildSeedState()
    for (const key of Object.keys(first) as (keyof typeof first)[]) {
      const value = first[key]
      if (value !== null && typeof value === 'object') {
        expect(value, key).not.toBe(second[key])
      }
    }
  })

  it('returns the same defaults every time', () => {
    // The seed baseline is no longer exported: `Readonly<T>` is shallow, so an
    // exported reference to the module-level seed arrays stayed mutable. The
    // values are asserted through buildSeedState, which always hands out a copy.
    const a = buildSeedState()
    const b = buildSeedState()
    expect(a.currentView).toBe('home')
    expect(a.sortBy).toBe('updated')
    expect(a.sortDir).toBe('desc')
    expect(a.entities).toEqual(seedEntities)
    expect(a.entities).not.toBe(b.entities)
  })
})
