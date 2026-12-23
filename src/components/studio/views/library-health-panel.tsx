'use client'

import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Merge, ShieldAlert } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import {
  buildLibraryHealth,
  duplicateNames,
  summarizeHealth,
  type HealthIssue,
} from '@/lib/studio/library-health'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import { ConfirmDialog } from '../ui/shared-primitives'

/** Findings shown before the list is expanded. */
const PREVIEW_LIMIT = 3

/** Display name for an entity id, or an empty string when it is unknown. */
const nameOf = (names: ReadonlyMap<string, string>, id: string | undefined): string => {
  if (id === undefined) return ''
  return names.get(id) ?? ''
}

/** One finding row with its available fix. */
const HealthRow = ({
  issue,
  names,
  onOpen,
  onMerge,
}: {
  issue: HealthIssue
  names: ReadonlyMap<string, string>
  onOpen: (id: string) => void
  onMerge: (issue: HealthIssue) => void
}) => (
  <li className="border-t border-border px-4 py-3 first:border-t-0">
    <p className="flex items-center gap-1.5 text-label-lg font-semibold text-ink">
      <ShieldAlert
        className={`h-3.5 w-3.5 shrink-0 ${issue.severity === 'error' ? 'text-amber-700 dark:text-amber-400' : 'text-ink-faint'}`}
      />
      {issue.title}
    </p>
    <p className="mt-1 text-label-lg leading-relaxed text-ink-mute">{issue.detail}</p>
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
      {issue.entityIds.slice(0, 3).map((id) => (
        <button
          key={id}
          onClick={() => { onOpen(id) }}
          className="min-h-touch text-caption font-medium text-saffron-deep underline-offset-2 hover:underline focus-ring"
        >
          {names.get(id) ?? id}
        </button>
      ))}
      {issue.kind === 'duplicate-name' && issue.entityIds.length === 2 && (
        <button
          onClick={() => { onMerge(issue) }}
          className="flex min-h-touch items-center gap-1 rounded-md border border-border px-3 text-caption font-semibold text-ink-soft transition-colors hover:border-saffron/50 hover:text-ink focus-ring"
        >
          <Merge className="h-3.5 w-3.5" />
          {libraryT('library.health.mergeFirst')}
        </button>
      )}
    </div>
    {issue.kind === 'duplicate-name' && issue.entityIds.length > 2 && (
      <p className="mt-1 text-caption text-ink-faint">
        {duplicateNames(issue, names).join(' · ')}
      </p>
    )}
  </li>
)

/**
 * Integrity and duplicate findings for the whole library. Renders nothing when
 * the corpus is clean, so a healthy library never grows a permanent warning box.
 */
export const LibraryHealthPanel = () => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const startEdit = useStudioStore((s) => s.startEdit)
  const mergeEntities = useStudioStore((s) => s.mergeEntities)
  const [expanded, setExpanded] = useState(false)
  const [pendingMerge, setPendingMerge] = useState<HealthIssue | null>(null)

  const issues = useMemo(() => buildLibraryHealth(entities, claims), [entities, claims])
  const names = useMemo(
    () =>
      new Map<string, string>(
        entities.map((entity): [string, string] => [entity.id, entity.name]),
      ),
    [entities],
  )
  const summary = summarizeHealth(issues)

  if (issues.length === 0) return null
  const visible = expanded ? issues : issues.slice(0, PREVIEW_LIMIT)
  const remaining = issues.length - visible.length
  const [survivorId, loserId] = pendingMerge?.entityIds ?? []
  const survivorName = nameOf(names, survivorId)
  const loserName = nameOf(names, loserId)

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-serif text-lg font-semibold text-ink">
          <ShieldAlert className="h-4 w-4 text-saffron" />
          {libraryT('library.health.title')}
          <span
            aria-live="polite"
            className="rounded-full bg-saffron-soft px-2 py-0.5 font-mono text-caption text-saffron-deep"
          >
            {summary.errors > 0
              ? libraryT('library.health.toFix', String(summary.errors))
              : libraryT('library.health.toReview', String(summary.warnings))}
          </span>
        </h2>
        {issues.length > PREVIEW_LIMIT && (
          <button
            onClick={() => { setExpanded(!expanded) }}
            className="flex min-h-touch items-center gap-1 text-label-lg font-medium text-saffron-deep transition-colors hover:text-saffron focus-ring"
          >
            {expanded
              ? libraryT('library.footer.showFewer')
              : libraryT('library.footer.showAll', String(issues.length))}
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
      </div>
      <ul className="overflow-hidden rounded-lg border border-border bg-card">
        {visible.map((issue) => (
          <HealthRow
            key={issue.id}
            issue={issue}
            names={names}
            onOpen={startEdit}
            onMerge={setPendingMerge}
          />
        ))}
      </ul>
      {remaining > 0 && (
        <p className="mt-2 text-caption text-ink-faint">
          {libraryT('library.health.moreFindings', String(remaining))}
        </p>
      )}

      <ConfirmDialog
        open={pendingMerge !== null}
        onConfirm={() => {
          if (survivorId && loserId) mergeEntities(survivorId, loserId)
          setPendingMerge(null)
        }}
        onCancel={() => { setPendingMerge(null) }}
        title={libraryT('library.health.mergeTitle')}
        body={libraryT('library.health.mergeBody', loserName, survivorName)}
        confirmLabel={libraryT('library.health.mergeConfirm')}
      />
    </section>
  )
}
