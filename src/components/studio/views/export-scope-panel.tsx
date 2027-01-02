'use client'

import { useMemo, useState } from 'react'
import type { Entity } from '@/lib/studio/types'
import type { SavedSearch } from '@/lib/studio/saved-searches'
import { planStubTargets, type DependencyPolicy, type ExportSelectionPlan } from '@/lib/export/selection'
import type { UnsupportedScopeFacet } from '@/lib/export/saved-search-scope'
import { translate } from '@/lib/i18n/messages/export'
import type { ExportScopeChoice } from './export-scope-choice'

/**
 * Records rendered at once. A selection is a deliberate act, not a browse: the
 * filter reaches the rest, and the count line says how many are hidden, so the
 * panel never pretends a long library is fully on screen.
 */
const MAX_VISIBLE_RECORDS = 50

/**
 * Every control is its own 44px target (`h-touch`/`min-h-touch` = the
 * `--spacing-touch` token), because `e2e/touch-targets.spec.ts` measures the
 * Export view's `input`/`button` boxes directly — a padded label around a 16px
 * checkbox does not satisfy WCAG 2.5.5 for the checkbox.
 */
const CONTROL_BOX = 'h-touch w-touch shrink-0 accent-saffron'

/** The four ways a user can scope an export, in display order. */
const SCOPE_KINDS = ['workspace', 'entities', 'tag', 'saved-search'] as const

/** Localized label for each scope kind. */
const SCOPE_LABELS: Record<(typeof SCOPE_KINDS)[number], string> = {
  workspace: translate('export.scope.workspace'),
  entities: translate('export.scope.entities'),
  tag: translate('export.scope.tag'),
  'saved-search': translate('export.scope.savedSearch'),
}

/** Hint shown under each scope label. */
const SCOPE_HINTS: Partial<Record<(typeof SCOPE_KINDS)[number], string>> = {
  workspace: translate('export.scope.workspaceHint'),
}

/** Props for the export scope panel. */
export interface ExportScopePanelProps {
  /** The library the user scopes over. */
  entities: Entity[]
  /** Saved collections available for scoping (ADR 060). */
  savedSearches?: SavedSearch[]
  /** Current scope choice (controlled). */
  choice: ExportScopeChoice
  /** Scope change sink. */
  onChoiceChange: (choice: ExportScopeChoice) => void
  /** Current dependency policy (controlled). */
  policy: DependencyPolicy
  /** Dependency policy change sink. */
  onPolicyChange: (policy: DependencyPolicy) => void
  /** The resolved plan this panel previews. */
  plan: ExportSelectionPlan
  /** Collection facets the evaluator could not honor. */
  unsupportedFacets?: UnsupportedScopeFacet[]
}

/** Sorted, de-duplicated tag names in the library. */
const tagNamesOf = (entities: Entity[]): string[] => {
  const names = new Set<string>()
  for (const entity of entities) for (const tag of entity.tags) names.add(tag)
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** Props for the record list inside the panel. */
interface RecordPickerProps {
  entities: Entity[]
  chosen: ReadonlySet<string>
  onToggle: (id: string) => void
  onSelectAll: (ids: string[]) => void
  onClear: () => void
}

/** Searchable checklist of records, kept separate so filtering stays local. */
const RecordPicker = ({ entities, chosen, onToggle, onSelectAll, onClear }: RecordPickerProps) => {
  const [filter, setFilter] = useState('')
  const needle = filter.trim().toLowerCase()
  const matches = useMemo(
    () =>
      needle === ''
        ? entities
        : entities.filter(
            (entity) =>
              entity.name.toLowerCase().includes(needle) ||
              entity.tags.some((tag) => tag.toLowerCase().includes(needle)),
          ),
    [entities, needle],
  )
  const visible = matches.slice(0, MAX_VISIBLE_RECORDS)

  return (
    <div className="mb-3">
      <label className="mb-1 block text-label font-semibold text-ink-soft" htmlFor="export-scope-filter">
        {translate('export.scope.filter')}
      </label>
      <input
        id="export-scope-filter"
        type="search"
        value={filter}
        onChange={(event) => { setFilter(event.target.value) }}
        className="mb-2 min-h-touch w-full rounded-md border border-border bg-background px-2 py-1 text-label-lg text-ink focus-ring"
      />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { onSelectAll(visible.map((entity) => entity.id)) }}
          className="min-h-touch rounded-md border border-border px-2 py-1 text-label text-ink-soft transition-colors hover:border-saffron/40 hover:text-saffron-deep focus-ring"
        >
          {translate('export.scope.selectAll')}
        </button>
        <button
          type="button"
          onClick={onClear}
          className="min-h-touch rounded-md border border-border px-2 py-1 text-label text-ink-soft transition-colors hover:border-saffron/40 hover:text-saffron-deep focus-ring"
        >
          {translate('export.scope.clearAll')}
        </button>
        <span className="text-label text-ink-mute">
          {translate('export.scope.checkedCount', String(chosen.size), String(entities.length))}
        </span>
      </div>
      {visible.length === 0 ? (
        <p className="text-label text-ink-mute">{translate('export.scope.listEmpty')}</p>
      ) : (
        <ul className="max-h-56 space-y-1 overflow-y-auto pr-1">
          {visible.map((entity) => (
            <li key={entity.id}>
              <label className="flex min-h-touch items-center gap-2 text-label-lg text-ink">
                <input
                  type="checkbox"
                  className={CONTROL_BOX}
                  checked={chosen.has(entity.id)}
                  onChange={() => { onToggle(entity.id) }}
                />
                {entity.name}
              </label>
            </li>
          ))}
        </ul>
      )}
      {matches.length > visible.length && (
        <p className="mt-1 text-label text-ink-mute">
          {translate('export.scope.truncated', String(visible.length), String(matches.length))}
        </p>
      )}
    </div>
  )
}

/** Renders the scope choice, the link policy and the pre-export evidence. */
export const ExportScopePanel = ({
  entities,
  savedSearches = [],
  choice,
  onChoiceChange,
  policy,
  onPolicyChange,
  plan,
  unsupportedFacets = [],
}: ExportScopePanelProps) => {
  const tags = useMemo(() => tagNamesOf(entities), [entities])
  const chosen = useMemo(
    () => new Set<string>(choice.kind === 'entities' ? choice.entityIds : []),
    [choice],
  )
  const isScoped = choice.kind !== 'workspace'
  const stubTargets = planStubTargets(plan)

  /** Switches scope kind, keeping whatever the user already chose where it applies. */
  const pickKind = (kind: (typeof SCOPE_KINDS)[number]) => {
    if (kind === 'workspace') return onChoiceChange({ kind: 'workspace' })
    if (kind === 'entities') {
      return onChoiceChange({
        kind: 'entities',
        entityIds: choice.kind === 'entities' ? choice.entityIds : [],
      })
    }
    if (kind === 'tag') return onChoiceChange({ kind: 'tag', tag: tags[0] ?? '' })
    return onChoiceChange({ kind: 'saved-search', savedSearchId: savedSearches[0]?.id ?? '' })
  }

  /** Toggles one record, emitting ids in library order so state cannot reorder. */
  const toggleRecord = (id: string) => {
    const next = new Set(chosen)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChoiceChange({
      kind: 'entities',
      entityIds: entities.filter((entity) => next.has(entity.id)).map((entity) => entity.id),
    })
  }

  /** Replaces the selection with `ids`, again in library order. */
  const replaceRecords = (ids: string[]) => {
    const wanted = new Set(ids)
    onChoiceChange({
      kind: 'entities',
      entityIds: entities.filter((entity) => wanted.has(entity.id)).map((entity) => entity.id),
    })
  }

  return (
    <section
      aria-labelledby="export-scope-heading"
      className="mb-6 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="export-scope-heading" className="font-serif text-body-lg font-semibold text-ink">
        {translate('export.scope.title')}
      </h2>
      <p className="mb-3 text-label-lg leading-relaxed text-ink-mute">
        {translate('export.scope.subtitle')}
      </p>

      <fieldset className="mb-4">
        <legend className="mb-1 text-label font-semibold text-ink-soft">
          {translate('export.scope.legend')}
        </legend>
        {SCOPE_KINDS.map((kind) => (
          <label key={kind} className="flex items-start gap-2 text-label-lg text-ink">
            <input
              type="radio"
              name="export-scope-kind"
              className={CONTROL_BOX}
              checked={choice.kind === kind}
              onChange={() => { pickKind(kind) }}
            />
            <span>
              {SCOPE_LABELS[kind]}
              {SCOPE_HINTS[kind] !== undefined && (
                <span className="block text-label text-ink-mute">{SCOPE_HINTS[kind]}</span>
              )}
            </span>
          </label>
        ))}
      </fieldset>

      {choice.kind === 'entities' && (
        <RecordPicker
          entities={entities}
          chosen={chosen}
          onToggle={toggleRecord}
          onSelectAll={replaceRecords}
          onClear={() => { replaceRecords([]) }}
        />
      )}

      {choice.kind === 'tag' && (
        <div className="mb-4">
          {tags.length === 0 ? (
            <p className="text-label text-ink-mute">{translate('export.scope.noTags')}</p>
          ) : (
            <select
              aria-label={translate('export.scope.tag')}
              value={choice.tag}
              onChange={(event) => { onChoiceChange({ kind: 'tag', tag: event.target.value }) }}
              className="min-h-touch w-full rounded-md border border-border bg-background px-2 py-1 text-label-lg text-ink focus-ring"
            >
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {choice.kind === 'saved-search' && (
        <div className="mb-4">
          {savedSearches.length === 0 ? (
            <p className="text-label text-ink-mute">{translate('export.scope.noCollections')}</p>
          ) : (
            <select
              aria-label={translate('export.scope.savedSearch')}
              value={choice.savedSearchId}
              onChange={(event) => {
                onChoiceChange({ kind: 'saved-search', savedSearchId: event.target.value })
              }}
              className="min-h-touch w-full rounded-md border border-border bg-background px-2 py-1 text-label-lg text-ink focus-ring"
            >
              {savedSearches.map((saved) => (
                <option key={saved.id} value={saved.id}>
                  {saved.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <fieldset className="mb-3" disabled={!isScoped}>
        <legend className="mb-1 text-label font-semibold text-ink-soft">
          {translate('export.scope.linksLegend')}
        </legend>
        <label className="flex items-start gap-2 text-label-lg text-ink">
          <input
            type="radio"
            name="export-scope-links"
            className={CONTROL_BOX}
            checked={policy.outgoingLinks === 'stub'}
            onChange={() => { onPolicyChange({ ...policy, outgoingLinks: 'stub' }) }}
          />
          <span>
            {translate('export.scope.linksStub')}
            <span className="block text-label text-ink-mute">{translate('export.scope.linksStubHint')}</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-label-lg text-ink">
          <input
            type="radio"
            name="export-scope-links"
            className={CONTROL_BOX}
            checked={policy.outgoingLinks === 'drop'}
            onChange={() => { onPolicyChange({ ...policy, outgoingLinks: 'drop' }) }}
          />
          <span>
            {translate('export.scope.linksDrop')}
            <span className="block text-label text-ink-mute">{translate('export.scope.linksDropHint')}</span>
          </span>
        </label>
        <label className="mt-1 flex items-start gap-2 text-label-lg text-ink">
          <input
            type="checkbox"
            className={CONTROL_BOX}
            checked={policy.includeInboundLinks}
            onChange={() => {
              onPolicyChange({ ...policy, includeInboundLinks: !policy.includeInboundLinks })
            }}
          />
          <span>
            {translate('export.scope.inbound')}
            <span className="block text-label text-ink-mute">{translate('export.scope.inboundHint')}</span>
          </span>
        </label>
      </fieldset>

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="rounded-md bg-muted/40 p-3 text-label-lg leading-relaxed text-ink-soft"
      >
        <div className="mb-1 text-label font-semibold text-ink">
          {translate('export.scope.preview.title')}
        </div>
        <ul className="list-disc space-y-0.5 pl-4">
          {!isScoped && <li>{translate('export.scope.preview.workspace')}</li>}
          {plan.empty && <li>{translate('export.scope.preview.empty')}</li>}
          {isScoped && !plan.empty && (
            <li>
              {translate(
                'export.scope.preview.included',
                String(plan.entities.length),
                String(plan.claims.length),
                String(plan.links.length),
                String(plan.tags.length),
              )}
            </li>
          )}
          {isScoped && plan.excluded.entities > 0 && (
            <li>
              {translate(
                'export.scope.preview.excluded',
                String(plan.excluded.entities),
                String(plan.excluded.claims),
                String(plan.excluded.links),
                String(plan.excluded.tags),
              )}
            </li>
          )}
          {isScoped && stubTargets.length > 0 && (
            <li>
              {translate(
                'export.scope.preview.dependencies',
                String(stubTargets.length),
                stubTargets.map((target) => target.name ?? target.id).join(', '),
              )}
            </li>
          )}
          {plan.selectedMissingIds.length > 0 && (
            <li>{translate('export.scope.preview.missing', String(plan.selectedMissingIds.length))}</li>
          )}
          {plan.droppedLinks > 0 && (
            <li>{translate('export.scope.preview.removedLinks', String(plan.droppedLinks))}</li>
          )}
          {isScoped && plan.excluded.canvasNodes > 0 && (
            <li>{translate('export.scope.preview.canvas', String(plan.excluded.canvasNodes))}</li>
          )}
          {unsupportedFacets.length > 0 && <li>{translate('export.scope.preview.unsupportedFacet')}</li>}
          <li>{translate('export.scope.preview.unsupported')}</li>
        </ul>
      </div>
    </section>
  )
}
