import { describe, it, expect } from 'vitest'
import {
  STUDIO_AI_TOOLS,
  executeStudioTool,
  TOOL_SEARCH_LIMIT_DEFAULT,
  TOOL_SEARCH_LIMIT_MAX,
} from './tools'
import { buildContextPrompt, buildMessages } from './context'
import type { Entity, Claim } from '@/lib/studio/types'

const sampleEntities: Entity[] = [
  {
    id: 'ent-a',
    name: 'TRIZ Inventive Method',
    type: 'concept',
    description: 'Systematic innovation principles',
    content: 'Contradiction matrix and separation principles',
    tags: ['triz', 'engineering'],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    links: [{ targetId: 'ent-b', relation: 'relates to' }],
  },
  {
    id: 'ent-b',
    name: 'Altshuller Matrix',
    type: 'note',
    description: 'Table of 39 parameters and 40 principles',
    content: 'Mapped parameters and inventive principles',
    tags: ['matrix'],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    links: [],
  },
]

const sampleClaims: Claim[] = [
  {
    id: 'clm-1',
    entityId: 'ent-a',
    statement: 'Technical contradictions can be resolved without compromise.',
    confidence: 0.9,
    verification: 'verified',
    createdAt: '2026-09-01T00:00:00.000Z',
  },
]

describe('AI Tools Module', () => {
  it('exposes defined STUDIO_AI_TOOLS schemas', () => {
    expect(STUDIO_AI_TOOLS.length).toBe(4)
    const toolNames = STUDIO_AI_TOOLS.map((t) => t.function.name)
    expect(toolNames).toContain('search_library')
    expect(toolNames).toContain('get_entity_claims')
    expect(toolNames).toContain('get_graph_neighborhood')
    expect(toolNames).toContain('find_path')
  })

  it('executes search_library tool successfully', () => {
    const res = executeStudioTool(
      'search_library',
      { query: 'Altshuller', limit: 3 },
      sampleEntities,
      sampleClaims,
    )
    expect(res.success).toBe(true)
    const data = res.data as { name: string }[]
    expect(data.length).toBeGreaterThan(0)
    expect(data[0].name).toContain('Altshuller')
  })

  it('advertises the real default and cap in the limit schema copy (plan 264 #12)', () => {
    const searchTool = STUDIO_AI_TOOLS.find((tool) => tool.function.name === 'search_library')
    const limit = searchTool?.function.parameters.properties.limit
    expect(limit).toBeDefined()
    // The copy is generated from the constants the executor enforces, so it
    // cannot drift into advertising a stale default or an unbounded range.
    expect(limit?.description).toContain(`default: ${TOOL_SEARCH_LIMIT_DEFAULT}`)
    expect(limit?.description).toContain(`at most ${TOOL_SEARCH_LIMIT_MAX}`)
  })

  it('treats a NaN limit argument as the default, not zero results (plan 264 finding 12)', () => {
    const res = executeStudioTool(
      'search_library',
      { query: 'Altshuller', limit: Number.NaN },
      sampleEntities,
      sampleClaims,
    )
    expect(res.success).toBe(true)
    expect((res.data as unknown[]).length).toBeGreaterThan(0)
  })

  it('clamps an out-of-range limit argument to the bounded range', () => {
    const zero = executeStudioTool('search_library', { query: 'Altshuller', limit: 0 }, sampleEntities, sampleClaims)
    expect(zero.success).toBe(true)
    expect((zero.data as unknown[]).length).toBeGreaterThan(0)

    // More matching documents than TOOL_SEARCH_LIMIT_MAX, so the upper clamp
    // actually binds (a small fixture would make the assertion vacuous).
    const many: Entity[] = Array.from({ length: TOOL_SEARCH_LIMIT_MAX + 10 }, (_, i) => ({
      id: `ent-clamp-${i}`,
      name: `Clamp Probe ${i}`,
      type: 'concept' as const,
      description: 'clamp fixture',
      content: '',
      tags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      links: [],
    }))
    const huge = executeStudioTool('search_library', { query: 'Clamp Probe', limit: 10_000 }, many, [])
    expect(huge.success).toBe(true)
    expect((huge.data as unknown[]).length).toBe(TOOL_SEARCH_LIMIT_MAX)
  })

  it('executes get_entity_claims tool successfully', () => {
    const res = executeStudioTool(
      'get_entity_claims',
      { entityId: 'ent-a' },
      sampleEntities,
      sampleClaims,
    )
    expect(res.success).toBe(true)
    const data = res.data as Claim[]
    expect(data).toHaveLength(1)
    expect(data[0].id).toBe('clm-1')
  })

  it('executes get_graph_neighborhood tool successfully', () => {
    const res = executeStudioTool(
      'get_graph_neighborhood',
      { entityId: 'ent-a' },
      sampleEntities,
      sampleClaims,
    )
    expect(res.success).toBe(true)
    const data = res.data as { id: string; name: string }[]
    expect(data).toHaveLength(1)
    expect(data[0].id).toBe('ent-b')
  })

  it('executes find_path with hop relations and names', () => {
    const res = executeStudioTool(
      'find_path',
      { fromId: 'ent-a', toId: 'ent-b' },
      sampleEntities,
      sampleClaims,
    )
    expect(res.success).toBe(true)
    const data = res.data as {
      found: boolean
      nodeIds: string[]
      names: string[]
      edges: { relation: string }[]
    }
    expect(data.found).toBe(true)
    expect(data.nodeIds).toEqual(['ent-a', 'ent-b'])
    expect(data.names).toEqual(['TRIZ Inventive Method', 'Altshuller Matrix'])
    expect(data.edges[0]?.relation).toBe('relates to')
  })

  it('reports no path between disconnected entities', () => {
    const isolated: Entity[] = [
      ...sampleEntities,
      {
        id: 'ent-c',
        name: 'Standalone Note',
        type: 'note',
        description: '',
        content: '',
        tags: [],
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        links: [],
      },
    ]
    const res = executeStudioTool('find_path', { fromId: 'ent-a', toId: 'ent-c' }, isolated, sampleClaims)
    expect(res.success).toBe(true)
    expect(res.data).toEqual({ found: false, reason: 'no-path' })
  })

  it('handles unknown tools gracefully', () => {
    const res = executeStudioTool('nonexistent_tool', {}, sampleEntities, sampleClaims)
    expect(res.success).toBe(false)
    expect(res.error).toContain('Unknown tool')
  })
})

describe('AI Context Budget Options', () => {
  it('respects maxResults and maxSnippetLength options', () => {
    const prompt = buildContextPrompt(
      'TRIZ',
      sampleEntities,
      sampleClaims,
      true,
      undefined,
      { maxResults: 1, maxSnippetLength: 10 },
    )
    expect(prompt).toContain('Relevant entities')
    expect(prompt).toContain('TRIZ')
  })

  it('builds full message array with budget options', () => {
    const messages = buildMessages(
      [],
      'Explain TRIZ',
      sampleEntities,
      sampleClaims,
      true,
      undefined,
      { maxResults: 2 },
    )
    expect(messages).toHaveLength(3)
    expect(messages[0].role).toBe('system')
    expect(messages[1].role).toBe('user')
    expect(messages[1].content).toContain('Relevant entities')
    expect(messages[2]).toMatchObject({ role: 'user', content: 'Explain TRIZ' })
  })
})
