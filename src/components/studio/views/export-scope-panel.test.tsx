import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Entity, Claim } from '@/lib/studio/types'
import type { ValidatedLink } from '@/lib/studio/schema'
import type { SavedSearch } from '@/lib/studio/saved-searches'
import {
  DEFAULT_DEPENDENCY_POLICY,
  resolveExportSelection,
  type DependencyPolicy,
  type ExportScope,
} from '@/lib/export/selection'
import { DEFAULT_SCOPE_CHOICE, type ExportScopeChoice } from './export-scope-choice'
import { ExportScopePanel } from './export-scope-panel'

/** Builds an entity with only the fields the panel and resolver read. */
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

const ALPHA = makeEntity('e1', 'Alpha', {
  tags: ['work'],
  links: [{ targetId: 'e2', relation: 'cites' }],
})
const BETA = makeEntity('e2', 'Beta', { tags: ['work'] })
const SECRET = makeEntity('e3', 'Secret note', { tags: ['private'] })

const ENTITIES = [ALPHA, BETA, SECRET]
const CLAIMS: Claim[] = [
  { id: 'c1', entityId: 'e1', statement: 's', confidence: 0.9, verification: 'verified' },
  { id: 'c2', entityId: 'e2', statement: 's', confidence: 0.9, verification: 'verified' },
]
const LINKS: ValidatedLink[] = [
  { id: 'l1', sourceId: 'e1', targetId: 'e3', type: 'cites', createdAt: '2027-01-01T00:00:00.000Z' },
]

/** A saved collection fixture. */
const COLLECTION: SavedSearch = {
  id: 's1',
  name: 'Work in progress',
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

/** Renders the panel over the shared corpus with a resolved plan. */
const renderPanel = ({
  choice = DEFAULT_SCOPE_CHOICE,
  scope = choice,
  policy = DEFAULT_DEPENDENCY_POLICY,
  onChoiceChange = vi.fn(),
  onPolicyChange = vi.fn(),
  savedSearches = [] as SavedSearch[],
  unsupportedFacets = [] as ('has-conflicts')[],
}: {
  choice?: ExportScopeChoice
  scope?: ExportScopeChoice
  policy?: DependencyPolicy
  onChoiceChange?: (choice: ExportScopeChoice) => void
  onPolicyChange?: (policy: DependencyPolicy) => void
  savedSearches?: SavedSearch[]
  unsupportedFacets?: ('has-conflicts')[]
} = {}) => {
  const resolvedScope: ExportScope = (() => {
    if (scope.kind !== 'saved-search') return scope
    return { kind: 'saved-search', entityIds: ['e1', 'e2'] }
  })()
  const plan = resolveExportSelection(
    { entities: ENTITIES, claims: CLAIMS, links: LINKS },
    resolvedScope,
    policy,
  )
  render(
    <ExportScopePanel
      entities={ENTITIES}
      savedSearches={savedSearches}
      choice={choice}
      onChoiceChange={onChoiceChange}
      policy={policy}
      onPolicyChange={onPolicyChange}
      plan={plan}
      unsupportedFacets={unsupportedFacets}
    />,
  )
  return { onChoiceChange, onPolicyChange, plan }
}

describe('ExportScopePanel: scope choice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('defaults to the whole workspace and says the backup path is untouched', () => {
    renderPanel()
    expect(screen.getByRole('radio', { name: /whole workspace/i })).toBeChecked()
    expect(screen.getByRole('status').textContent).toContain('whole workspace is exported')
  })

  it('asks the caller for an explicit selection when chosen records is picked', () => {
    const { onChoiceChange } = renderPanel()
    fireEvent.click(screen.getByRole('radio', { name: /chosen records/i }))
    expect(onChoiceChange).toHaveBeenCalledWith({ kind: 'entities', entityIds: [] })
  })

  it('lists the library with the chosen records checked', () => {
    renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    expect(screen.getByRole('checkbox', { name: 'Alpha' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Beta' })).not.toBeChecked()
  })

  it('reports chosen ids in library order when a record is checked', () => {
    const { onChoiceChange } = renderPanel({ choice: { kind: 'entities', entityIds: ['e2'] } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Alpha' }))
    expect(onChoiceChange).toHaveBeenCalledWith({ kind: 'entities', entityIds: ['e1', 'e2'] })
  })

  it('filters the record list without changing the selection', () => {
    const { onChoiceChange } = renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    fireEvent.change(screen.getByLabelText('Filter records'), { target: { value: 'beta' } })
    expect(screen.queryByRole('checkbox', { name: 'Alpha' })).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Beta' })).not.toBeChecked()
    expect(onChoiceChange).not.toHaveBeenCalled()
  })

  it('scopes by tag when everything tagged is picked', () => {
    const { onChoiceChange } = renderPanel()
    fireEvent.click(screen.getByRole('radio', { name: /everything tagged/i }))
    expect(onChoiceChange).toHaveBeenCalledWith({ kind: 'tag', tag: 'private' })
  })

  it('names the saved collection to scope by', () => {
    const { onChoiceChange } = renderPanel({ savedSearches: [COLLECTION] })
    fireEvent.click(screen.getByRole('radio', { name: /saved collection/i }))
    expect(onChoiceChange).toHaveBeenCalledWith({ kind: 'saved-search', savedSearchId: 's1' })
  })

  it('explains that there is nothing to scope by yet', () => {
    renderPanel({ choice: { kind: 'saved-search', savedSearchId: 's1' } })
    expect(screen.getByText(/No saved collections yet/)).toBeDefined()
  })
})

describe('ExportScopePanel: dependency policy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps outgoing links by default and can remove them on request', () => {
    const { onPolicyChange } = renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    expect(screen.getByRole('radio', { name: /keep the target id as a stub/i })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: /remove them/i }))
    expect(onPolicyChange).toHaveBeenCalledWith({ outgoingLinks: 'drop', includeInboundLinks: false })
  })

  it('leaves inbound links out until the user asks for them', () => {
    const { onPolicyChange } = renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    const inbound = screen.getByRole('checkbox', { name: /links pointing into the selection/i })
    expect(inbound).not.toBeChecked()
    fireEvent.click(inbound)
    expect(onPolicyChange).toHaveBeenCalledWith({ outgoingLinks: 'stub', includeInboundLinks: true })
  })

  it('disables link controls while the whole workspace is exported', () => {
    renderPanel()
    expect(screen.getByRole('radio', { name: /remove them/i })).toBeDisabled()
  })
})

describe('ExportScopePanel: preflight', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('states what is included and what is left out before the export runs', () => {
    renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    const preview = screen.getByRole('status').textContent ?? ''
    expect(preview).toContain('Included: 1 entities · 1 claims')
    expect(preview).toContain('Left out: 2 entities · 1 claims')
  })

  it('names the records that are only kept as dependency stubs', () => {
    renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    const preview = screen.getByRole('status').textContent ?? ''
    expect(preview).toContain('dependency stub')
    expect(preview).toContain('Secret note')
  })

  it('warns that chosen records which no longer exist will be skipped', () => {
    const plan = resolveExportSelection(
      { entities: ENTITIES, claims: CLAIMS, links: LINKS },
      { kind: 'entities', entityIds: ['e1', 'gone'] },
    )
    render(
      <ExportScopePanel
        entities={ENTITIES}
        choice={{ kind: 'entities', entityIds: ['e1', 'gone'] }}
        onChoiceChange={vi.fn()}
        policy={DEFAULT_DEPENDENCY_POLICY}
        onPolicyChange={vi.fn()}
        plan={plan}
      />,
    )
    expect(screen.getByRole('status').textContent).toContain('1 selected record(s) no longer exist')
  })

  it('reports links the policy removes', () => {
    renderPanel({
      choice: { kind: 'entities', entityIds: ['e1'] },
      policy: { outgoingLinks: 'drop', includeInboundLinks: false },
    })
    expect(screen.getByRole('status').textContent).toContain('2 link(s) will be removed')
  })

  it('discloses graph records that point outside the selection', () => {
    const plan = resolveExportSelection(
      {
        entities: ENTITIES,
        claims: CLAIMS,
        graph: {
          nodes: [
            { id: 'e1', label: 'Alpha', type: 'note', x: 0, y: 0 },
            { id: 'e3', label: 'Secret note', type: 'note', x: 1, y: 1 },
          ],
          edges: [],
        },
      },
      { kind: 'entities', entityIds: ['e1'] },
    )
    render(
      <ExportScopePanel
        entities={ENTITIES}
        choice={{ kind: 'entities', entityIds: ['e1'] }}
        onChoiceChange={vi.fn()}
        policy={DEFAULT_DEPENDENCY_POLICY}
        onPolicyChange={vi.fn()}
        plan={plan}
      />,
    )
    expect(screen.getByRole('status').textContent).toContain('1 graph or mind-map item(s)')
  })

  it('blocks an empty scope instead of substituting the whole workspace', () => {
    renderPanel({ choice: { kind: 'entities', entityIds: [] } })
    const preview = screen.getByRole('status').textContent ?? ''
    expect(preview).toContain('Nothing is in scope')
    expect(preview).not.toContain('whole workspace is exported')
  })

  it('always discloses that attachments never leave the browser', () => {
    renderPanel({ choice: { kind: 'entities', entityIds: ['e1'] } })
    expect(screen.getByRole('status').textContent).toContain('Attachments are not part of any export')
  })

  it('discloses a collection facet it could not evaluate', () => {
    renderPanel({
      choice: { kind: 'saved-search', savedSearchId: 's1' },
      unsupportedFacets: ['has-conflicts'],
    })
    expect(screen.getByRole('status').textContent).toContain('not evaluated for export')
  })
})
